import { spawn } from "node:child_process";
import { constants } from "node:os";
import process from "node:process";
import { parseArgs } from "node:util";
import { BoardError, completeTask } from "@openboard/contract";
import type { Client } from "@the-vibe-company/openboard";
import { withClaimStorage } from "../../claims.ts";
import { durationPart, leaseSeconds } from "../../duration.ts";
import { type Command, type CommandContext, Misuse } from "../index.ts";
import { saveTaskClaim } from "./claim.ts";

type Claimed = Awaited<ReturnType<Client["claimTask"]>>;
type Task = Claimed["task"];
type QueueInput = Parameters<Client["claimNextTask"]>[0];
type Interrupt = "SIGINT" | "SIGTERM";
type ChildExit = { code: number; signal: NodeJS.Signals | null } | { error: unknown };
type RunInput = {
  target: string | QueueInput;
  lease?: number;
  result?: string;
  command: readonly [string, ...string[]];
};

const requestTimeout = 5000;
const signalCode = (signal: NodeJS.Signals) => 128 + (constants.signals[signal] ?? 0);
const claimLost = (error: unknown) => error instanceof Error && "code" in error && error.code === "claim_lost";
const isTimeout = (error: unknown): error is DOMException =>
  error instanceof DOMException && error.name === "TimeoutError";
const isInterrupt = (signal: NodeJS.Signals | null): signal is Interrupt => signal === "SIGINT" || signal === "SIGTERM";
const requested = (signal: AbortSignal) => (signal.reason === "SIGTERM" ? "SIGTERM" : "SIGINT");

class LeaseRenewalTimeout extends BoardError {
  constructor() {
    super("unreachable", "the board timed out while renewing the task lease");
  }
}

function parseRun(ctx: CommandContext): RunInput {
  const [executable, ...args] = ctx.args.slice(ctx.optionsEnd);
  if (!executable) throw new Misuse("put the command to run after --");
  const { values, positionals } = parseRunOptions(ctx.args.slice(0, ctx.optionsEnd));
  const { ready, label, from, wait, result } = values;
  const [id] = positionals;
  if (positionals.length > 1 || (ready === undefined) === (id === undefined) || ready === "") {
    throw new Misuse("give one task ID or --ready with a channel");
  }
  if (ready === undefined && (label || from || wait !== undefined)) {
    throw new Misuse("--label, --from and --wait require --ready");
  }
  const { maxLength = 1000 } = completeTask.input.body.properties.result;
  if (
    result !== undefined &&
    (!result.trim() || result.length > maxLength || !result.isWellFormed() || result.includes("\0"))
  )
    throw new Misuse(`result must contain 1 to ${maxLength} characters of text without NUL or lone surrogates`);
  const lease = values.lease === undefined ? undefined : leaseSeconds(values.lease);
  const seconds = wait === undefined ? undefined : durationPart(wait, 1);
  if (seconds !== undefined && (!Number.isFinite(seconds) || seconds > 300)) {
    throw new Misuse("--wait takes a duration from 0 to 300 seconds");
  }
  const labels = Object.create(null) as Record<string, string>;
  for (const pair of label ?? []) {
    const at = pair.indexOf("=");
    const [key, value] = [pair.slice(0, at), pair.slice(at + 1)];
    if (at < 1) throw new Misuse("--label takes an exact key=value");
    if (Object.hasOwn(labels, key) && labels[key] !== value) throw new Misuse(`conflicting filters for label ${key}`);
    labels[key] = value;
  }
  const queue = { channel: ready ?? "", from, wait: seconds, lease, label: label && labels };
  const target = ready === undefined ? (id ?? "").replace(/^#/, "") : queue;
  return { target, lease, result, command: [executable, ...args] };
}

function parseRunOptions(args: string[]) {
  try {
    return parseArgs({
      args,
      allowPositionals: true,
      options: {
        ready: { type: "string" },
        label: { type: "string", multiple: true },
        from: { type: "string", multiple: true },
        wait: { type: "string" },
        lease: { type: "string" },
        result: { type: "string" },
      },
    });
  } catch (error) {
    if (error instanceof TypeError) throw new Misuse(error.message);
    throw error;
  }
}

async function claimFromQueue(ctx: CommandContext, { wait, ...query }: QueueInput, signal: AbortSignal) {
  if (!wait) return ctx.client.claimNextTask(query, { signal: ctx.timeoutSignal(requestTimeout) });
  const deadline = ctx.now() + wait * 1000;
  while (!signal.aborted) {
    const started = ctx.now();
    // A signal stops future polls. The current response may already carry a committed claim to release.
    const hold = Math.max(0, Math.min(5, (deadline - started) / 1000));
    const response = await ctx.client.claimNextTask(
      { ...query, wait: hold },
      {
        signal: ctx.timeoutSignal(Math.ceil(hold * 1000) + requestTimeout),
      },
    );
    if (response.task || signal.aborted || ctx.now() >= deadline) return response;
    // A server that drains its long polls may answer early.
    const pause = Math.min(250 - (ctx.now() - started), deadline - ctx.now());
    if (pause > 0) await ctx.wait(pause, signal);
    if (ctx.now() >= deadline) break;
  }
  return { task: null };
}

const proof = ({ task, claim }: Claimed) => ({ id: task.id, epoch: claim.epoch, token: claim.token });

async function acquire(ctx: CommandContext, { target, lease }: RunInput, signal: AbortSignal) {
  const polling = typeof target !== "string" && Boolean(target.wait);
  let acquired: Claimed | undefined;
  try {
    await saveTaskClaim(
      ctx,
      async () => {
        if (signal.aborted) return { task: null };
        const response =
          typeof target === "string"
            ? await ctx.client.claimTask({ id: target, lease }, { signal: ctx.timeoutSignal(requestTimeout) })
            : await claimFromQueue(ctx, target, signal);
        if (response.task && "claim" in response) acquired = response;
        return response;
      },
      polling,
    );
    if (acquired && polling && !(await savedClaim(ctx, acquired, false)))
      throw new BoardError("claim_lost", "the saved claim was replaced before the command could start");
  } catch (error) {
    if (acquired) await ctx.client.releaseTask(proof(acquired), { signal: ctx.timeoutSignal(requestTimeout) });
    else if (signal.aborted) return undefined;
    throw error;
  }
  return acquired;
}

async function settledTask(ctx: CommandContext, held: Claimed): Promise<Task | undefined> {
  const { message } = await ctx.client.readThread(
    { id: held.task.id, limit: 1 },
    { signal: ctx.timeoutSignal(requestTimeout) },
  );
  const task = message.task;
  if (task?.epoch !== held.claim.epoch) return undefined;
  if (task.state === "completed" || task.state === "failed") return { ...message, task };
  if ((task.state === "blocked" && task.blocked?.kind !== "edited") || task.state === "canceled") {
    if (await settledByHolder(ctx, held, task.state)) return { ...message, task };
  }
}

async function settledByHolder(ctx: CommandContext, held: Claimed, state: "blocked" | "canceled") {
  const signal = ctx.timeoutSignal(requestTimeout);
  let after = String(held.task.version);
  while (!signal.aborted) {
    const { events, cursor } = await ctx.client.readEvents({ re: held.task.id, after }, { signal });
    for (const event of events) {
      if (event.type === "task.expired" || event.type === "task.released") return false;
      if (event.type === "task.blocked" || event.type === "task.canceled")
        return event.type === `task.${state}` && event.payload.by.actor === held.task.task.claim?.actor;
    }
    if (cursor === after) return false;
    after = cursor;
  }
  return false;
}

async function maintainLease(ctx: CommandContext, held: Claimed, lease: number | undefined, done: AbortSignal) {
  const { BoardError } = await import("@the-vibe-company/openboard");
  const interval = Math.max(10_000, ((lease ?? 900) * 1000) / 3);
  let until = Date.parse(held.claim.until);
  let delay = interval;
  let retryTimeout: DOMException | undefined;
  while (!done.aborted) {
    try {
      await ctx.wait(Math.max(0, Math.min(delay, until - ctx.now())), done);
    } catch (error) {
      if (done.aborted) return;
      throw error;
    }
    if (done.aborted) return;
    try {
      const remaining = until - ctx.now();
      if (remaining <= 0) {
        throw retryTimeout ?? new BoardError("claim_lost", "the task lease expired while the command ran");
      }
      const renewed = await ctx.client.renewTask(
        { ...proof(held), lease },
        {
          signal: ctx.timeoutSignal(Math.ceil(Math.min(requestTimeout, remaining))),
        },
      );
      until = Date.parse(renewed.until);
      delay = interval;
      retryTimeout = undefined;
    } catch (error) {
      if (claimLost(error)) {
        const task = await settledTask(ctx, held);
        if (task) return task;
        throw error;
      }
      if (done.aborted) return; // The final fenced write can still settle the task.
      // Retry transient failures within the lease. An expired claim cannot fence further work.
      const remaining = until - ctx.now();
      retryTimeout = isTimeout(error) ? error : undefined;
      const transient = error instanceof BoardError && (error.status >= 500 || error.status === 429);
      if (remaining <= 0 && retryTimeout) throw new LeaseRenewalTimeout();
      if (!(remaining > 0) || !(retryTimeout || transient)) throw error;
      const retryAfter = transient ? error.retryAfter : undefined;
      delay = Math.min(interval, (retryAfter ?? 1) * 1000, remaining);
    }
  }
}

async function execute(ctx: CommandContext, input: RunInput, held: Claimed, interrupt: AbortSignal) {
  const grouped = process.platform !== "win32" && !process.stdin.isTTY;
  const env = { ...ctx.env, BOARD_TASK: held.task.id, BOARD_PROFILE: ctx.profile ?? ctx.env.BOARD_PROFILE };
  let child: ReturnType<typeof spawn>;
  try {
    child = spawn(input.command[0], input.command.slice(1), {
      env,
      stdio: ["inherit", ctx.json ? 2 : "inherit", "inherit"],
      detached: grouped,
    });
  } catch (error) {
    return { exit: { error } };
  }
  const done = new AbortController();
  const closed = new Promise<ChildExit>((resolve) => {
    let failure: { error: unknown } | undefined;
    child.once("error", (error) => {
      failure = { error };
    });
    child.once("close", (code, signal) => {
      done.abort();
      resolve(failure ?? { code: code ?? (signal ? signalCode(signal) : 1), signal });
    });
  });
  const send = (signal: NodeJS.Signals) => {
    if (!grouped || !child.pid) return child.kill(signal);
    try {
      return process.kill(-child.pid, signal);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  };
  let stopping: Promise<void> | undefined;
  const stop = (signal: Interrupt) => {
    if (done.signal.aborted || stopping) return;
    send(signal);
    const forceStop = () => {
      if (grouped || !done.signal.aborted) send("SIGKILL");
    };
    stopping = ctx.wait(5000, done.signal).then(forceStop, forceStop);
  };
  const forward = () => stop(requested(interrupt));
  interrupt.addEventListener("abort", forward);
  if (interrupt.aborted) forward();
  const renewal = maintainLease(ctx, held, input.lease, done.signal).then(
    (settled) => ({ settled }),
    (error: unknown) => {
      stop("SIGTERM");
      return { error };
    },
  );
  try {
    const exit = await closed;
    const result = await renewal;
    await stopping;
    if ("error" in result) {
      if (!claimLost(result.error)) {
        if (result.error instanceof LeaseRenewalTimeout) await releaseAfterLeaseTimeout(ctx, held, result.error);
        else await settle(ctx, held, exit, "SIGTERM");
        await savedClaim(ctx, held, true);
      }
      throw result.error;
    }
    return { exit, settled: result.settled };
  } finally {
    interrupt.removeEventListener("abort", forward);
  }
}

async function releaseAfterLeaseTimeout(ctx: CommandContext, held: Claimed, timeout: LeaseRenewalTimeout) {
  try {
    await ctx.client.releaseTask(proof(held), { signal: ctx.timeoutSignal(requestTimeout) });
  } catch (error) {
    if (claimLost(error)) return;
    if (isTimeout(error) || error instanceof (await import("@the-vibe-company/openboard")).BoardError) {
      // Renewal may have committed. Preserve its diagnostic and leave the proof for recovery.
      throw timeout;
    }
    throw error;
  }
}

async function savedClaim(ctx: CommandContext, held: Claimed, remove: boolean) {
  const key = { boardUrl: ctx.boardUrl, actor: held.task.task.claim!.actor, id: held.task.id };
  return withClaimStorage(ctx.home, async (read) => {
    const saved = read(key);
    const ours = saved?.epoch === held.claim.epoch && saved.token === held.claim.token;
    return { result: ours, entry: remove && ours ? { key, claim: null } : undefined };
  });
}

async function settle(
  ctx: CommandContext,
  held: Claimed,
  exit: ChildExit,
  signal: Interrupt | undefined,
  result?: string,
  interrupt?: AbortSignal,
): Promise<{ task: Task; outcome: string }> {
  const options = { signal: ctx.timeoutSignal(requestTimeout) };
  const claim = proof(held);
  try {
    if (signal || "error" in exit) {
      return { ...(await ctx.client.releaseTask(claim, options)), outcome: "released" };
    }
    if (exit.code === 0) {
      return { ...(await ctx.client.completeTask({ ...claim, result }, options)), outcome: "completed" };
    }
    const reason = exit.signal ? `killed by ${exit.signal}` : `exited ${exit.code}`;
    return { ...(await ctx.client.failTask({ ...claim, reason }, options)), outcome: "failed" };
  } catch (error) {
    // A successful terminal write wins the race. A failed write may leave a claim to release.
    if (!signal && !("error" in exit) && interrupt?.aborted && !claimLost(error))
      return settle(ctx, held, exit, requested(interrupt));
    const task = claimLost(error) && (await settledTask(ctx, held));
    if (!task) throw error;
    return { task, outcome: task.task.state };
  }
}

async function runClaimed(ctx: CommandContext, held: Claimed, input: RunInput, interrupt: AbortSignal) {
  try {
    if (!(Date.parse(held.claim.until) > ctx.now()))
      throw new BoardError("claim_lost", "the task claim ended before the command could start");
    const run = interrupt.aborted
      ? { exit: { code: 0, signal: null } as ChildExit, settled: undefined }
      : await execute(ctx, input, held, interrupt);
    const { exit, settled } = run;
    const signal = interrupt.aborted
      ? requested(interrupt)
      : "signal" in exit && isInterrupt(exit.signal)
        ? exit.signal
        : undefined;
    const answer = settled
      ? { task: settled, outcome: settled.task.state }
      : await settle(ctx, held, exit, signal, input.result, interrupt);
    await savedClaim(ctx, held, true);
    if (interrupt.aborted || signal) return signalCode(signal ?? requested(interrupt));
    if ("error" in exit) {
      const missing = (exit.error as NodeJS.ErrnoException).code === "ENOENT";
      throw new BoardError(missing ? "not_found" : "invalid_request", "could not start the task command");
    }
    const answerJson = { ...answer, ...(exit.code ? { code: exit.code } : {}) };
    ctx.output.out(ctx.json ? JSON.stringify(answerJson, null, 2) : `${answer.outcome} ${held.task.id}`);
    return exit.code;
  } catch (error) {
    if (claimLost(error)) await savedClaim(ctx, held, true);
    throw error;
  }
}

export const runCommand: Command = {
  async run(ctx) {
    const input = parseRun(ctx);
    const sigint = ctx.interrupt();
    const sigterm = ctx.interrupt("SIGTERM");
    const signal = AbortSignal.any([sigint.signal, sigterm.signal]);
    try {
      const held = signal.aborted ? undefined : await acquire(ctx, input, signal);
      if (held) return await runClaimed(ctx, held, input, signal);
      if (signal.aborted) return signalCode(requested(signal));
      if (typeof input.target === "string") throw new Error("claim by ID returned no task");
      ctx.output.out(ctx.json ? JSON.stringify({ task: null }) : `no ready task in ${input.target.channel}`);
      return 1;
    } finally {
      sigint.release();
      sigterm.release();
    }
  },
};
