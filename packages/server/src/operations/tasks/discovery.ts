import { BoardError, type ThreadSummary } from "@openboard/contract";
import { grants } from "@openboard/core";
import type { BoardView, TaskCountQuery, TaskListQuery } from "@openboard/ports";
import { canListMentionActors, canReadChannel } from "../../auth/access.ts";
import { callerCan, type Principal } from "../../deps.ts";
import { checkDiscoveryRead } from "../channels.ts";
import type { BoardContext } from "../index.ts";

type DiscoveryContext = Pick<BoardContext, "by" | "reauthorize" | "signal" | "shutdown"> & {
  board: Pick<BoardView, "countTasks" | "listChannels" | "listTasks">;
};
const CHANNEL_BATCH = 8;
const CHANNEL_SCAN_BATCHES = 64;
const TASK_SCAN_BATCHES = 20;
const LATEST_SCAN_LIMIT = 2_000;
const MAX_EXACT_DENIALS = 32;
const READ_SCOPE_ATTEMPTS = 5;

function scanLimit() {
  return new BoardError("unavailable", "task discovery scan limit reached", { hint: "Retry with a specific channel." });
}

async function* channelBatches(ctx: DiscoveryContext, by: Principal) {
  let after: string | undefined;
  for (let batch = 0; batch < CHANNEL_SCAN_BATCHES; batch++) {
    checkDiscoveryRead(ctx);
    const { channels } = await ctx.board.listChannels({ after, limit: CHANNEL_BATCH + 1 });
    checkDiscoveryRead(ctx);
    const page = channels.slice(0, CHANNEL_BATCH);
    yield page.filter(({ path }) => canReadChannel(by, path));
    if (channels.length <= CHANNEL_BATCH) return;
    after = page.at(-1)?.path;
  }
  throw scanLimit();
}

async function withStableReadScope<T>(
  ctx: DiscoveryContext,
  read: (by: Principal) => Promise<T | undefined>,
): Promise<{ value: T; by: Principal }> {
  let by = ctx.by;
  for (let attempt = 0; attempt < READ_SCOPE_ATTEMPTS; attempt++) {
    checkDiscoveryRead(ctx);
    const value = await read(by);
    checkDiscoveryRead(ctx);
    const current = await ctx.reauthorize();
    checkDiscoveryRead(ctx);
    if (value !== undefined && JSON.stringify(current[callerCan]) === JSON.stringify(by[callerCan])) {
      return { value, by: current };
    }
    by = current;
  }
  throw new BoardError("unavailable", "task discovery could not obtain a stable snapshot", {
    hint: "Retry the request.",
  });
}

/** With a readable wildcard, only a rule that removes read can make a channel invisible. */
function exactReadDenials(ctx: DiscoveryContext, by: Principal): string[] | undefined {
  const can = by[callerCan] ?? {};
  if (!canReadChannel(by, "*")) return undefined;
  const denied = [];
  for (const [pattern, permissions] of Object.entries(can)) {
    checkDiscoveryRead(ctx);
    if (grants.withImplied(permissions).includes("read")) continue;
    if (pattern.endsWith("/") || denied.length === MAX_EXACT_DENIALS) return undefined;
    denied.push(pattern);
  }
  return denied;
}

function activity({ message, last }: ThreadSummary) {
  return Number(last?.id ?? message.id);
}

const EXPIRING_STATES = ["claimed", "ready", "blocked"];

function latestCanChangeWithoutWrites(query: TaskListQuery, tasks: readonly ThreadSummary[]) {
  const states = EXPIRING_STATES.filter((state) => query.states.includes(state)).length;
  return (
    (states > 0 && states < EXPIRING_STATES.length) || tasks.some(({ message }) => message.task?.state === "claimed")
  );
}

async function latestByChannel(ctx: DiscoveryContext, by: Principal, query: TaskListQuery, head: number) {
  let tasks: ThreadSummary[] = [];
  for await (const channels of channelBatches(ctx, by)) {
    const pages = await Promise.all(channels.map(({ path }) => ctx.board.listTasks({ ...query, channel: path })));
    for (const page of pages) {
      checkDiscoveryRead(ctx);
      if (page.head !== head) return undefined;
      tasks.push(...page.tasks);
    }
    tasks = tasks
      .sort((left, right) => activity(left) - activity(right) || Number(left.message.id) - Number(right.message.id))
      .slice(-query.limit);
  }
  return { tasks, head };
}

async function latestReadableTasks(ctx: DiscoveryContext, query: TaskListQuery) {
  const { value, by } = await withStableReadScope(ctx, async (scope) => {
    const first = await ctx.board.listTasks(query);
    checkDiscoveryRead(ctx);
    const visible = (task: ThreadSummary) => canReadChannel(scope, task.message.channel);
    if (first.tasks.every(visible)) return first;

    if (exactReadDenials(ctx, scope)) {
      // Widen the activity-ordered page until it has enough visible results or is exhausted.
      let limit = Math.max(100, query.limit * 2);
      while (true) {
        checkDiscoveryRead(ctx);
        const page = await ctx.board.listTasks({ ...query, limit });
        checkDiscoveryRead(ctx);
        const tasks = page.tasks.filter(visible);
        if (tasks.length >= query.limit || page.tasks.length < limit) {
          return { tasks: tasks.slice(-query.limit), head: page.head };
        }
        if (limit === LATEST_SCAN_LIMIT) throw scanLimit();
        limit = Math.min(limit * 2, LATEST_SCAN_LIMIT);
      }
    }

    const snapshot = await latestByChannel(ctx, scope, query, first.head);
    if (!snapshot || !latestCanChangeWithoutWrites(query, snapshot.tasks)) return snapshot;
    // At a fixed head, a claim can only expire once. Checking both sides of the
    // scan detects effective-state changes without requiring a write lock.
    const confirmed = await latestByChannel(ctx, scope, query, first.head);
    return JSON.stringify(confirmed) === JSON.stringify(snapshot) ? snapshot : undefined;
  });
  return { ...value, by };
}

export async function readableTasks(ctx: DiscoveryContext, query: TaskListQuery) {
  if (query.latest) return latestReadableTasks(ctx, query);
  const { limit } = query;
  let scan = query;
  let visible: ThreadSummary[] = [];
  for (let batch = 0; batch < TASK_SCAN_BATCHES; batch++) {
    checkDiscoveryRead(ctx);
    const { tasks, head } = await ctx.board.listTasks(scan);
    checkDiscoveryRead(ctx);
    const by = await ctx.reauthorize();
    checkDiscoveryRead(ctx);
    visible = visible.concat(tasks).filter(({ message }) => canReadChannel(by, message.channel));
    const last = tasks.at(-1);
    if (visible.length >= limit || tasks.length < scan.limit || !last) {
      return { tasks: visible.slice(0, limit), head, by };
    }
    scan = { ...scan, after: Number(last.message.id), limit: Math.max(limit, 100) };
  }
  // A short page would advance the caller to the board head, skipping unscanned tasks.
  throw scanLimit();
}

const EMPTY_COUNTS = Object.freeze({
  open: 0,
  waiting: 0,
  ready: 0,
  claimed: 0,
  blocked: 0,
  completed: 0,
  failed: 0,
  canceled: 0,
  all: 0,
});

type Counts = Awaited<ReturnType<DiscoveryContext["board"]["countTasks"]>>;
const STATES = Object.keys(EMPTY_COUNTS) as (keyof Counts)[];

type ChannelCounts = { channel: string; counts: Counts };

type CountFacets = Omit<TaskCountQuery, "channel" | "under">;

async function channelCounts(ctx: DiscoveryContext, channel: string, facets: CountFacets): Promise<ChannelCounts> {
  checkDiscoveryRead(ctx);
  return { channel, counts: await ctx.board.countTasks({ ...facets, channel }) };
}

async function countsSnapshot(
  ctx: DiscoveryContext,
  head: number,
  counts: Counts,
  claimed: readonly ChannelCounts[],
  facets: CountFacets,
) {
  // At an unchanged head, claims can only expire. Read live claims again to
  // ensure that their effective states held across the aggregate's reads.
  for (let offset = 0; offset < claimed.length; offset += CHANNEL_BATCH) {
    checkDiscoveryRead(ctx);
    const before = claimed.slice(offset, offset + CHANNEL_BATCH);
    const after = await Promise.all(before.map(({ channel }) => channelCounts(ctx, channel, facets)));
    if (after.some((sample, index) => sample.counts.claimed !== before[index]?.counts.claimed)) return undefined;
  }
  checkDiscoveryRead(ctx);
  return (await ctx.board.listChannels({ limit: 1 })).head === head ? counts : undefined;
}

async function countsExcluding(ctx: DiscoveryContext, denied: readonly string[], facets: CountFacets) {
  const { board } = ctx;
  const { head } = await board.listChannels({ limit: 1 });
  const excluded: ChannelCounts[] = [];
  for (const channel of denied) excluded.push(await channelCounts(ctx, channel, facets));
  checkDiscoveryRead(ctx);
  const counts = { ...(await board.countTasks(facets)) };
  for (const { counts: hidden } of excluded) {
    checkDiscoveryRead(ctx);
    for (const state of STATES) counts[state] -= hidden[state];
  }
  if (STATES.some((state) => counts[state] < 0)) return undefined;
  return countsSnapshot(
    ctx,
    head,
    counts,
    excluded.filter((sample) => sample.counts.claimed > 0),
    facets,
  );
}

async function countsByChannel(ctx: DiscoveryContext, by: Principal, facets: CountFacets) {
  const { head } = await ctx.board.listChannels({ limit: 1 });
  const counts = { ...EMPTY_COUNTS };
  const claimed: ChannelCounts[] = [];
  for await (const channels of channelBatches(ctx, by)) {
    const batch = await Promise.all(channels.map(({ path }) => channelCounts(ctx, path, facets)));
    for (const sample of batch) {
      checkDiscoveryRead(ctx);
      if (sample.counts.claimed) claimed.push(sample);
      for (const state of STATES) counts[state] += sample.counts[state];
    }
  }
  return countsSnapshot(ctx, head, counts, claimed, facets);
}

export async function readableTaskCounts(ctx: DiscoveryContext, facets: CountFacets = {}) {
  const { board } = ctx;
  const { value } = await withStableReadScope(ctx, async (by) => {
    if (canListMentionActors(by)) return board.countTasks(facets);
    const denied = exactReadDenials(ctx, by);
    return denied ? countsExcluding(ctx, denied, facets) : countsByChannel(ctx, by, facets);
  });
  return value;
}
