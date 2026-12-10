import { BoardError } from "@openboard/contract";
import { threadHandles, threadMessage } from "../format-thread.ts";
import { messageLine, messagePreview, shellWord, terminalLine } from "../output.ts";
import { type Command, type CommandContext, Misuse } from "./index.ts";
import { scheduleLine } from "./schedule/index.ts";
import { closest } from "./utility/suggest.ts";

/** A decimal argument names a message, as upstream's `read` takes it; anything else names a channel. */
const MESSAGE_ID = /^\d+$/;
const BOARD_CURSOR = /^(?:0|[1-9]\d{0,14})$/;
const OPTIONS = new Set([
  "--label",
  "--by",
  "--mentions",
  "--text",
  "--after",
  "--before",
  "--limit",
  "--from",
  "--re",
]);

function threadAfterError(ctx: CommandContext, id: string, wait?: { root: string; cursor: string }): BoardError {
  const command = [
    "ob",
    ...(ctx.profile === undefined ? [] : ["--as", ctx.profile]),
    ...(ctx.urlOverride === undefined ? [] : ["--url", ctx.urlOverride]),
  ];
  const read = { kind: "run", argv: [...command, "read", id] } as const;
  return new BoardError(
    "invalid_request",
    "--after on a thread takes a message ID from that thread, not a feed cursor.",
    {
      hint: "Pass the thread root ID or one of its reply IDs. To wait for updates, use a decimal board cursor with ob wait.",
      next: wait
        ? [read, { kind: "run", argv: [...command, "wait", "--re", wait.root, "--after", wait.cursor] }]
        : [read],
    },
  );
}

/** The thread of message `id`: the message, then each reply indented under it. */
async function readThread(
  ctx: CommandContext,
  input: Parameters<CommandContext["client"]["readThread"]>[0],
  labels: readonly string[],
): Promise<void> {
  const { id, after } = input;
  if (after !== undefined && !BOARD_CURSOR.test(after)) throw threadAfterError(ctx, id);
  const thread = await ctx.client.readThread(input).catch(async (error: unknown) => {
    if (after !== undefined) {
      const { BoardError } = await import("@the-vibe-company/openboard");
      if (
        error instanceof BoardError &&
        error.code === "invalid_request" &&
        error.message === "after: that ID isn't a message of this thread"
      ) {
        // A read target can be a reply, but the wait filter needs the root ID.
        const thread = await ctx.client.readThread({ id, limit: 1 }).catch(() => undefined);
        const wait =
          thread && Number(after) <= Number(thread.cursor) ? { root: thread.message.id, cursor: after } : undefined;
        throw threadAfterError(ctx, id, wait);
      }
    }
    throw error;
  });
  const filters = labels.map((label) => {
    const at = label.indexOf("=");
    return at < 0 ? { key: label } : { key: label.slice(0, at), values: label.slice(at + 1).split("|") };
  });
  const replies = thread.replies.filter((reply) =>
    filters.every(({ key, values }) =>
      [reply, thread.message].some(({ labels }) => {
        const value = labels && Object.hasOwn(labels, key) ? labels[key] : undefined;
        return value !== undefined && (values === undefined || values.includes(value));
      }),
    ),
  );
  if (ctx.json) return ctx.output.out(JSON.stringify({ ...thread, replies }, null, 2));
  const handles = await threadHandles(ctx.client, [thread.message, ...replies]);
  ctx.output.out(threadMessage(thread.message, handles));
  for (const reply of replies) ctx.output.out(threadMessage(reply, handles, "  "));
  for (const schedule of thread.schedules ?? []) ctx.output.out(`  ${terminalLine(scheduleLine(schedule, ctx.now()))}`);
}

type ChannelInput = Parameters<CommandContext["client"]["listThreads"]>[0];

/** Keep the channel, filters and limit in the next read. */
function channelReadCommand(
  { channel, label = [], by, mentions, text, from, re, limit }: ChannelInput,
  { profile, urlOverride }: CommandContext,
  boundary: "--before" | "--after",
  cursor: string,
): string {
  const labels = label.flatMap((value) => ["--label", value]);
  const author = by === undefined ? [] : ["--by", by];
  const mentioned = mentions === undefined ? [] : ["--mentions", mentions];
  const as = (by === "me" || mentions === "me") && profile !== undefined ? ["--as", profile] : [];
  const search = text === undefined ? [] : ["--text", text];
  const pageSize = limit === undefined ? [] : ["--limit", String(limit)];
  const board = urlOverride === undefined ? [] : ["--url", urlOverride];
  return [
    "ob",
    ...as,
    ...board,
    "read",
    ...(channel === undefined ? [] : [channel]),
    ...labels,
    ...author,
    ...mentioned,
    ...search,
    ...(from === undefined ? [] : ["--from", from]),
    ...(re === undefined ? [] : ["--re", re]),
    boundary,
    cursor,
    ...pageSize,
  ]
    .map(shellWord)
    .join(" ");
}

/** Elapsed time in the same units as upstream's channel summaries. */
function age(createdAt: string, now: number): string {
  const seconds = Math.max(0, Math.round((now - Date.parse(createdAt)) / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h`;
  return `${Math.floor(seconds / 86400)}d`;
}

async function channelExists(client: CommandContext["client"], target: string): Promise<boolean> {
  const subtree = target.endsWith("/");
  const exact = subtree ? target.slice(0, -1) : target;
  // The directory caps prefix length even though channel paths can be longer.
  const prefix = exact.slice(0, 501);
  let after: string | undefined;
  do {
    const page = await client.listChannels({ prefix, after });
    if (page.channels.some(({ path }) => path === exact || (subtree && path.startsWith(target)))) return true;
    const next = page.next;
    if (next && ((after !== undefined && next <= after) || (!subtree && next > exact))) return false;
    after = next ?? undefined;
  } while (after !== undefined);
  return false;
}

/** A channel's thread roots and latest reply previews, ordered by activity, then the command for older ones. */
async function readChannel(ctx: CommandContext, input: ChannelInput): Promise<void> {
  const page = await ctx.client.listThreads(input);
  if (ctx.json) return ctx.output.out(JSON.stringify(page, null, 2));
  if (input.channel !== undefined && page.threads.length === 0 && !(await channelExists(ctx.client, input.channel))) {
    const directory = await ctx.client.listChannels({ limit: 500 }).catch(() => undefined);
    const match = closest(input.channel.replace(/\/$/, ""), directory?.channels.map(({ path }) => path) ?? []);
    const suggestion = match ? `. Did you mean ${match}?` : "";
    ctx.output.err(terminalLine(`warning: unknown channel ${input.channel}${suggestion}`));
  }
  const now = ctx.now();
  for (const { message, replies, last } of page.threads) {
    const count = replies === 1 ? "1 reply" : `${replies} replies`;
    const author = message.author?.handle || message.by.actor;
    ctx.output.out(
      terminalLine(
        `#${message.id}  ${author} · ${age(message.createdAt, now)}  ${messagePreview(message.text)}  (${count})`,
      ),
    );
    if (last) ctx.output.out(`  Latest reply: ${terminalLine(messageLine(last))}`);
  }
  ctx.output.out(`cursor: ${terminalLine(page.cursor)}`);
  const last = page.threads.at(-1);
  // A full forward page may leave unseen threads below the board head.
  if (input.after !== undefined && last && page.threads.length === (input.limit ?? 50)) {
    const after = channelReadCommand(input, ctx, "--after", (last.last ?? last.message).id);
    ctx.output.out(`more since then: ${terminalLine(after)}`);
  } else {
    const after = channelReadCommand(input, ctx, "--after", page.cursor);
    ctx.output.out(`new since then: ${terminalLine(after)}`);
  }
  if (typeof page.older === "string") {
    ctx.output.out(`older: ${terminalLine(channelReadCommand(input, ctx, "--before", page.older))}`);
  }
}

export const readCommand: Command = {
  async run(ctx) {
    const positional: string[] = [];
    const labels: string[] = [];
    let by: string | undefined;
    let mentions: string | undefined;
    let text: string | undefined;
    let from: string | undefined;
    let re: string | undefined;
    let after: string | undefined;
    let before: string | undefined;
    let limit: number | undefined;
    for (let index = 0; index < ctx.args.length; index++) {
      const word = ctx.args[index] ?? "";
      if (index < ctx.optionsEnd && word.startsWith("--")) {
        if (!OPTIONS.has(word)) throw new Misuse(`unknown option ${word}`);
        const value = ctx.args[index + 1];
        if (index + 1 >= ctx.optionsEnd || value === undefined || value.startsWith("--")) {
          throw new Misuse(`${word} takes a value`);
        }
        if (word === "--label") labels.push(value);
        else if (word === "--by") by = value;
        else if (word === "--mentions") mentions = value;
        else if (word === "--text") text = value;
        else if (word === "--from") from = value;
        else if (word === "--re") re = value;
        else if (word === "--after") after = value;
        else if (word === "--before") before = value;
        else if (/^[1-9]\d{0,2}$/.test(value) && Number(value) <= 500) limit = Number(value);
        else throw new Misuse("--limit takes a whole number from 1 to 500");
        index++;
      } else {
        positional.push(word);
      }
    }
    const [target] = positional;
    if (positional.length > 1) throw new Misuse("expected one channel or message ID");
    if (target !== undefined && MESSAGE_ID.test(target)) {
      if (
        by !== undefined ||
        mentions !== undefined ||
        text !== undefined ||
        before !== undefined ||
        from !== undefined ||
        re !== undefined
      ) {
        throw new Misuse("--by, --mentions, --text, --before, --from and --re are only for thread listings");
      }
      if (labels.some((label) => !/^[a-z0-9][a-z0-9_.-]*(=.*)?$/.test(label))) {
        throw new Misuse("--label takes a key or key=value");
      }
      await readThread(ctx, { id: target, after, limit }, labels);
    } else {
      await readChannel(ctx, { channel: target, label: labels, by, mentions, text, from, re, before, after, limit });
    }
    return 0;
  },
};
