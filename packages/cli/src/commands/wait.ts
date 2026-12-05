import type { BoardError, BoardEvent } from "@the-vibe-company/openboard";
import { durationPart } from "../duration.ts";
import { messageLine, shellWord } from "../output.ts";
import { nonMessageEventLine, parseEventArgs } from "./event-filters/index.ts";
import { type Command, type CommandContext, Misuse } from "./index.ts";

const MAX_POLL_SECONDS = 120;
const MAX_TIMEOUT_MS = 2_147_483_647; // Largest delay supported by Node timers.
const FIRST_RETRY_MS = 500;
const MAX_RETRY_MS = 30_000;

function timeoutMs(value: string): number {
  const ms = value.endsWith("d") ? NaN : Math.ceil(durationPart(value, 1000));
  if (!Number.isFinite(ms) || ms <= 0 || ms > MAX_TIMEOUT_MS) {
    throw new Misuse("--timeout takes a positive duration in seconds, minutes or hours");
  }
  return ms;
}

/** Place an option-like target after the option terminator so the suggested command can be pasted. */
function commandArgv(verb: string, target: string | undefined, options: string[]): string[] {
  const args =
    target === undefined ? options : target.startsWith("--") ? [...options, "--", target] : [target, ...options];
  return ["ob", verb, ...args];
}

/** The SDK records the HTTP status even for proxy responses with no board error envelope. */
function transientFailure(error: unknown, ErrorClass: typeof BoardError): BoardError | undefined {
  if (error instanceof ErrorClass) return [500, 502, 503, 504].includes(error.status) ? error : undefined;
  // Fetch can still fail when the SDK reads the body of a successful HTTP response.
  if (error instanceof TypeError || (error instanceof Error && "code" in error)) {
    return new ErrorClass("unreachable", error.message);
  }
}

type EventInput = Parameters<CommandContext["client"]["readEvents"]>[0];

async function waitForEvent(
  ctx: CommandContext,
  input: EventInput,
  messageId: string | undefined,
  ms: number,
): Promise<BoardEvent | undefined> {
  const deadline = ctx.now() + ms;
  const signal = ctx.timeoutSignal(ms);
  let { after, re, ...filters } = input;
  let outage: BoardError | undefined;
  let delay = FIRST_RETRY_MS;

  while (!signal.aborted) {
    const remaining = deadline - ctx.now();
    if (remaining <= 0) break;
    // Capture the head before long-polling so a lost response cannot move the starting cursor.
    const wait = after === undefined ? 0 : Math.min(remaining / 1000, MAX_POLL_SECONDS);
    const request =
      messageId !== undefined && re === undefined
        ? ctx.client.readThread({ id: messageId, limit: 1 }, { signal }).then((thread) => ({ thread }))
        : ctx.client.readEvents({ ...filters, re, after, wait }, { signal }).then((page) => ({ page }));
    let result: Awaited<typeof request>;
    try {
      result = await request;
    } catch (error) {
      const { BoardError, WebPageError } = await import("@the-vibe-company/openboard");
      if (signal.aborted && deadlineAbort(error, signal, BoardError)) {
        break;
      }
      if (error instanceof WebPageError) throw error;
      const failure = transientFailure(error, BoardError);
      if (!failure) throw error;
      outage = failure;
      const pause = Math.min(delay, deadline - ctx.now());
      if (signal.aborted || pause <= 0) break;
      await ctx.wait(pause);
      delay = Math.min(MAX_RETRY_MS, delay * 2);
      continue;
    }
    outage = undefined;
    delay = FIRST_RETRY_MS;
    if ("thread" in result) {
      re = result.thread.message.thread;
      continue;
    }
    if (signal.aborted || ctx.now() >= deadline) return;
    const { page } = result;
    const event = filters.all === "true" ? page.events[0] : page.events.find((event) => "message" in event);
    if (event !== undefined) return event;
    after = page.cursor;
  }
  if (outage) throw outage;
}

function deadlineAbort(error: unknown, signal: AbortSignal, ErrorClass: typeof BoardError): boolean {
  return (
    error === signal.reason ||
    (error instanceof ErrorClass && error.code === "unreachable") ||
    (error instanceof DOMException && (error.name === "AbortError" || error.name === "TimeoutError"))
  );
}

export const waitCommand: Command = {
  async run(ctx) {
    const {
      positional: [target, ...extraTargets],
      filters,
      extra,
      filterArgs,
    } = parseEventArgs(ctx, {
      "--after": "--after takes a cursor",
      "--timeout": "--timeout takes a duration",
    });
    if (target === "" || extraTargets.length > 0) throw new Misuse("expected at most one channel or message ID");
    const timeout = extra["--timeout"];
    const duration = timeout ?? "30m";
    const ms = timeoutMs(duration);
    const globals = [
      ...(ctx.profile === undefined ? [] : ["--as", ctx.profile]),
      ...(ctx.urlOverride === undefined ? [] : ["--url", ctx.urlOverride]),
    ];
    const messageId = filters.re === undefined && /^\d+$/.test(target ?? "") ? target : undefined;
    const input = {
      channel: messageId === undefined ? target : undefined,
      ...filters,
      after: extra["--after"] ?? messageId,
    };
    const event = await waitForEvent(ctx, input, messageId, ms);
    if (event === undefined) {
      const readTarget = filters.re ?? target;
      const argv = commandArgv(readTarget === undefined ? "channels" : "read", readTarget, globals);
      const message = `Nothing matched within ${duration}.`;
      if (ctx.json)
        ctx.output.err(JSON.stringify({ status: 408, reason: "timeout", message, next: [{ kind: "run", argv }] }));
      else {
        ctx.output.err(`error: timeout: ${message}`);
        ctx.output.err(`next: ${argv.map(shellWord).join(" ")}`);
      }
      return 1;
    }
    const next = commandArgv("wait", target, [
      "--after",
      event.cursor,
      ...(timeout === undefined ? [] : ["--timeout", timeout]),
      ...globals,
      ...(ctx.json ? ["--json"] : []),
      ...filterArgs,
    ])
      .map(shellWord)
      .join(" ");
    if (ctx.json) ctx.output.out(JSON.stringify({ event, cursor: event.cursor, next }, null, 2));
    else {
      const line = "message" in event ? `${event.type}  ${messageLine(event.message)}` : nonMessageEventLine(event);
      ctx.output.out(`${line}\nnext: ${next}`);
    }
    return 0;
  },
};
