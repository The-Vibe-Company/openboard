import type { ThreadSummary } from "@openboard/contract";
import type { BoardView, TaskListQuery } from "@openboard/ports";
import { canListMentionActors, canReadChannel } from "../../auth/access.ts";
import { callerCan, type Principal } from "../../deps.ts";
import type { BoardContext } from "../index.ts";

const CHANNEL_BATCH = 8;

async function* channelBatches(board: BoardView, by: Principal) {
  let after: string | undefined;
  do {
    const { channels } = await board.listChannels({ after, limit: CHANNEL_BATCH });
    yield channels.filter(({ path }) => canReadChannel(by, path));
    after = channels.length === CHANNEL_BATCH ? channels.at(-1)?.path : undefined;
  } while (after !== undefined);
}

async function withStableReadScope<T>(ctx: BoardContext, start: Principal, read: (by: Principal) => Promise<T>) {
  let by = start;
  while (true) {
    ctx.signal.throwIfAborted();
    const value = await read(by);
    const current = await ctx.reauthorize();
    if (JSON.stringify(current[callerCan]) === JSON.stringify(by[callerCan])) return { value, by: current };
    by = current;
  }
}

function activity({ message, last }: ThreadSummary) {
  return Number(last?.id ?? message.id);
}

async function latestReadableTasks(ctx: BoardContext, query: TaskListQuery) {
  const { board } = ctx;
  // The board-level page remains a single query if none of its rows are hidden.
  const first = await board.listTasks(query);
  const by = await ctx.reauthorize();
  if (first.tasks.every(({ message }) => canReadChannel(by, message.channel))) return { ...first, by };

  const { value, by: current } = await withStableReadScope(ctx, by, async (scope) => {
    let tasks: ThreadSummary[] = [];
    for await (const channels of channelBatches(board, scope)) {
      const pages = await Promise.all(channels.map(({ path }) => board.listTasks({ ...query, channel: path })));
      // Resume at the first snapshot so later writes on channels already scanned are still discoverable.
      for (const { tasks: page } of pages)
        tasks.push(...page.filter(({ message }) => Number(message.id) <= first.head));
      // The latest reply ID (or root ID when there are no replies) is the stored thread activity.
      tasks = tasks.sort((left, right) => activity(left) - activity(right)).slice(-query.limit);
    }
    return { tasks, head: first.head };
  });
  return { ...value, by: current };
}

export async function readableTasks(ctx: BoardContext, query: TaskListQuery) {
  if (query.latest) return latestReadableTasks(ctx, query);
  const { board } = ctx;
  const { limit } = query;
  let scan = query;
  let visible: ThreadSummary[] = [];
  while (true) {
    const { tasks, head } = await board.listTasks(scan);
    const by = await ctx.reauthorize();
    visible = visible.concat(tasks).filter(({ message }) => canReadChannel(by, message.channel));
    const last = tasks.at(-1);
    if (visible.length >= limit || tasks.length < scan.limit || !last) {
      return { tasks: visible.slice(0, limit), head, by };
    }
    scan = { ...scan, after: Number(last.message.id), limit: Math.max(limit, 100) };
  }
}

export async function readableTaskCounts(ctx: BoardContext) {
  const { board } = ctx;
  const { value } = await withStableReadScope(ctx, ctx.by, async (by) => {
    if (canListMentionActors(by)) return board.countTasks({});
    const counts = {
      open: 0,
      waiting: 0,
      ready: 0,
      claimed: 0,
      blocked: 0,
      completed: 0,
      failed: 0,
      canceled: 0,
      all: 0,
    };
    const states = Object.keys(counts) as (keyof typeof counts)[];
    for await (const channels of channelBatches(board, by)) {
      const batch = await Promise.all(channels.map(({ path }) => board.countTasks({ channel: path })));
      for (const channel of batch) {
        for (const state of states) counts[state] += channel[state];
      }
    }
    return counts;
  });
  return value;
}
