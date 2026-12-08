import { BoardError, listThreads, type readThread } from "@openboard/contract";
import {
  channelFilter,
  effectiveTask,
  formatId,
  labelFilters,
  mentionFilter,
  parseId,
  textPattern,
} from "@openboard/core";
import type { BoardView, ThreadPosition } from "@openboard/ports";
import { canListMentionActors, canReadChannel, keepInsideCan, withoutMentionDetails } from "../auth/access.ts";
import { callerCan } from "../deps.ts";
import { checkDiscoveryRead } from "./channels.ts";
import type { BoardContext, Handler } from "./index.ts";

/** A message and its replies. An ID that is not a log position names no message. */
export const readThreadHandler: Handler<typeof readThread> = async (ctx, input) => {
  const id = parseId(input.id);
  // No message occupies position zero, so a malformed cursor fails the same membership check as a missing one.
  const after = input.after === undefined ? undefined : (parseId(input.after) ?? 0);
  const thread = id === null ? null : await ctx.board.thread(id, { after, limit: input.limit });
  if (!thread) throw new BoardError("message_not_found", `Couldn't find message #${input.id}.`);
  const message = effectiveTask(thread.message, ctx.now());
  const rows = await ctx.board.listSchedules({ thread: Number(message.id), channel: message.channel });
  const schedules = rows.map(({ schedule }) => schedule);
  if (canListMentionActors(ctx.by)) return { ...thread, message, schedules };
  return {
    message: withoutMentionDetails(message),
    replies: thread.replies.map(withoutMentionDetails),
    cursor: thread.cursor,
    schedules,
  };
};

/** A page's `older`, `"<active>.<root>"`, as a position; null when the text is not one. */
function parseOlder(text: string): { active: number; root: number } | null {
  const [active, root, ...rest] = text.split(".").map(parseId);
  if (active == null || root == null || rest.length > 0 || root < 1 || root > active) return null;
  return { active, root };
}

type ListInput = Parameters<Handler<typeof listThreads>>[1];
type PageReader = (page: {
  before?: ThreadPosition;
  after?: number;
  limit: number;
}) => ReturnType<BoardView["listThreads"]>;

function position({ message, last }: Awaited<ReturnType<PageReader>>["threads"][number]): ThreadPosition {
  return { active: Number((last ?? message).id), root: Number(message.id) };
}

async function scanReadable(
  ctx: BoardContext,
  by: BoardContext["by"],
  read: PageReader,
  bounds: { before?: ThreadPosition; after?: number; limit: number },
) {
  const { limit } = bounds;
  const forward = bounds.after !== undefined;
  const wanted = forward ? limit : limit + 1;
  const visible: Awaited<ReturnType<PageReader>>["threads"] = [];
  let page = bounds;
  let head: number | undefined;
  while (true) {
    checkDiscoveryRead(ctx);
    const fetched = await read(page);
    if (head !== undefined && fetched.head !== head) return undefined;
    head = fetched.head;
    const readable = fetched.threads.filter(({ message }) => canReadChannel(by, message.channel));
    visible.push(...(forward ? readable : readable.reverse()));
    const last = fetched.threads.at(-1);
    if (visible.length >= wanted || !last || (forward ? fetched.threads.length < page.limit : !fetched.older)) {
      const threads = visible.slice(0, limit);
      if (!forward) threads.reverse();
      const first = threads[0];
      return { threads, head, older: first && visible.length > limit ? position(first) : null };
    }
    const batch = Math.max(100, wanted - visible.length);
    page = forward
      ? { after: position(last).active, limit: batch }
      : { before: fetched.older ?? undefined, limit: batch };
  }
}

async function resolveThreadFilter({ board, by }: BoardContext, re: string | undefined) {
  if (re === undefined) return undefined;
  const id = parseId(re);
  const target = id === null ? null : await board.thread(id, { limit: 0 });
  if (id === null || !target || !canReadChannel(by, target.message.channel)) {
    throw new BoardError("message_not_found", `Couldn't find message #${re}.`);
  }
  const root = Number(target.message.id);
  return { root, reply: root === id ? undefined : id };
}

/**
 * The latest threads of a channel, or of `dev/` and every channel under it, or those before a page's `older`, oldest first, with the `older` that pages on; or
 * the first threads active after the cursor `after`, without one. Asking both ways is refused before either is read.
 */
export const listThreadsHandler: Handler<typeof listThreads> = async (ctx, input) => {
  const { page, by, before, after } = await listPage(ctx, input);
  const { threads: rows, head, older } = page;
  if ((before?.active ?? after ?? 0) > head) {
    throw new BoardError("invalid_cursor", `${before ? "before" : "after"}: cursor is ahead of the board`);
  }
  const threads = canListMentionActors(by)
    ? rows
    : rows.map(({ message, last, replies }) => ({
        message: withoutMentionDetails(message),
        last: last === null ? null : withoutMentionDetails(last),
        replies,
      }));
  if (after !== undefined) return { threads, cursor: formatId(head) };
  return { threads, cursor: formatId(head), older: older && `${formatId(older.active)}.${formatId(older.root)}` };
};

async function listPage(ctx: BoardContext, input: ListInput) {
  const { label, limit = 50, text } = input;
  const channels = input.channel === undefined ? undefined : channelFilter(input.channel);
  if (input.before !== undefined && input.after !== undefined) {
    throw new BoardError("invalid_request", "before pages back from a page's older, and after reads forward: pass one");
  }
  const labels = labelFilters(label);
  const before = input.before === undefined ? undefined : parseOlder(input.before);
  if (before === null) throw new BoardError("invalid_cursor", "before: pass a page's older as it came");
  const after = input.after === undefined ? undefined : parseId(input.after);
  if (after === null) throw new BoardError("invalid_cursor", "after: expected a decimal board cursor or message ID");
  let by = ctx.by;
  const bounds = { before, after, limit };
  for (let attempt = 0; attempt < 5; attempt++) {
    const re = await resolveThreadFilter({ ...ctx, by }, input.re);
    const everywhere = canListMentionActors(by);
    const read: PageReader = (page) =>
      ctx.board.listThreads(channels?.channel, labels, {
        ...page,
        author: input.by === "me" ? { actor: by.actor } : input.by === undefined ? undefined : { query: input.by },
        mentions: input.mentions === undefined ? undefined : mentionFilter(input.mentions, by.actor, everywhere),
        text: text === undefined ? undefined : textPattern(text),
        under: channels?.under,
        from: input.from,
        re,
      });
    if (channels || re || everywhere) return { page: await read(bounds), by, before, after };
    const page = await scanReadable(ctx, by, read, bounds);
    checkDiscoveryRead(ctx);
    const current = await ctx.reauthorize();
    if (page && JSON.stringify(current[callerCan]) === JSON.stringify(by[callerCan])) {
      return { page, by: current, before, after };
    }
    await keepInsideCan(listThreads, input, current, ctx.board);
    by = current;
  }
  throw new BoardError("unavailable", "thread discovery could not obtain a stable snapshot");
}
