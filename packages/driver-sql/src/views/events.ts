import type { Message } from "@openboard/contract";
import {
  type ActorSeen,
  type ChannelCreated,
  channelFilter,
  type EventFilters,
  formatId,
  isTailMessage,
  type LabelsChanged,
  type MessageDeleted,
  type MessageEdited,
  type MessagePosted,
  matchesEventChannel,
  type matchesEventMessage,
  matchesTailEvent,
  storedMessage,
  type TaskEvent,
  type WatchFailed,
} from "@openboard/core";
import type { BoardScope, BoardView, CommittedEvents, CommittedPage } from "@openboard/ports";
import type { Db, Dialect, Row } from "../db.ts";
import { type Fragment, query, sql } from "../sql.ts";
import { splice } from "./threads.ts";
import { parseMessage } from "./messages/view.ts";

const NEWEST_LOOKBACK = 2000;
/** Rows one forward feed read scans. */
const FORWARD_LIMIT = 200;

const feedTypes: Fragment = {
  fragment: () =>
    "('message.posted', 'message.edited', 'message.deleted', 'labels.changed', 'task.created', 'task.claimed', 'task.completed', 'task.failed', 'task.canceled', 'task.reopened', 'task.needs_changed', 'task.blocked', 'task.unblocked', 'task.assigned', 'task.ready', 'task.expired', 'task.released', 'watch.failed')",
};

/** Bookkeeping: events that concern no message, served only with `all` (docs/data-model.md, `visibility` 1). */
const bookkeepingTypes: Fragment = { fragment: () => "('actor.seen', 'channel.created')" };

const CHANNEL: Fragment = { fragment: () => "" };
const THREAD: Fragment = { fragment: () => "" };
const BOUNDS: Fragment = { fragment: () => "" };
const eventBounds = sql<"orgId" | "boardId" | "after">`WITH bounds AS MATERIALIZED (
  SELECT b.org_id, b.id, b.head, COALESCE((
    SELECT boundary.id FROM events boundary
    WHERE boundary.org_id = ${"orgId"} AND boundary.board_id = ${"boardId"}
      AND boundary.id > COALESCE(${"after"}, b.head) AND boundary.id <= b.head
    ORDER BY boundary.id LIMIT 1 OFFSET ${{ fragment: () => String(FORWARD_LIMIT - 1) }}
  ), (
    SELECT tail.id FROM events tail
    WHERE tail.org_id = ${"orgId"} AND tail.board_id = ${"boardId"}
      AND tail.id > COALESCE(${"after"}, b.head) AND tail.id <= b.head
    ORDER BY tail.id DESC LIMIT 1
  ), b.head) AS scan_cursor
  FROM boards b WHERE b.org_id = ${"orgId"} AND b.id = ${"boardId"}
)`;
const exactChannel = sql`AND e.channel = ${"channel"}`;
const subtreeChannel = sql`AND (e.channel = ${"channel"} OR substr(e.channel, 1, length(CAST(${"prefix"} AS TEXT))) = ${"prefix"})`;
const exactThread = sql`AND e.thread = ${"thread"}`;

export const DELETED_CHANNEL_HISTORY: Fragment = { fragment: () => "FALSE" };

/** Retain the log and cursors while withholding earlier incarnations of an exact channel. */
export const deletedChannelHistory = sql`EXISTS (SELECT 1 FROM events deletion
  WHERE deletion.org_id = ${"orgId"} AND deletion.board_id = ${"boardId"} AND deletion.channel = e.channel
    AND deletion.type = 'ob.channel.deleted' AND deletion.id > e.id)`;

function eventPage(newest: boolean, filtered = false) {
  const projectedView: Fragment = { fragment: () => (newest ? ", m.view AS current" : ", NULL AS current") };
  const joins: Fragment = {
    fragment: () =>
      newest ? "LEFT JOIN messages m ON m.org_id = e.org_id AND m.board_id = e.board_id AND m.id = e.message" : "",
  };
  const direction: Fragment = { fragment: () => (newest ? "DESC" : "ASC") };
  const newestOnly: Fragment = { fragment: () => (newest ? "1" : "0") };
  const source: Fragment = { fragment: () => (filtered ? "bounds" : "boards") };
  const end: Fragment = { fragment: () => (filtered ? "b.scan_cursor" : "b.head") };
  const scanned: Fragment = { fragment: () => (filtered ? "b.scan_cursor" : "NULL") };
  const start: Fragment = { fragment: () => (newest ? `b.head - ${NEWEST_LOOKBACK}` : "b.head") };
  const page = sql`${BOUNDS} SELECT b.head, ${scanned} AS scan_cursor, e.id, e.type, e.at, e.thread, e.message, e.channel, e.actor, e.principal,
    e.visibility, e.payload, ${DELETED_CHANNEL_HISTORY} AS channel_deleted,
    CASE WHEN ${"history"} = 1 AND e.visibility = 0 AND e.type IN ('message.edited', 'message.deleted', 'labels.changed', 'task.created', 'task.claimed', 'task.completed', 'task.failed', 'task.canceled', 'task.reopened', 'task.needs_changed', 'task.blocked', 'task.unblocked', 'task.assigned', 'task.ready', 'task.expired', 'task.released') THEN (
      SELECT p.payload FROM events p
      WHERE p.org_id = ${"orgId"} AND p.board_id = ${"boardId"} AND p.thread = e.thread
        AND p.message = e.message AND p.id < e.id AND p.visibility = 0
        AND p.type IN ('message.posted', 'message.edited', 'message.deleted', 'labels.changed', 'task.created', 'task.claimed', 'task.completed', 'task.failed', 'task.canceled', 'task.reopened', 'task.needs_changed', 'task.blocked', 'task.unblocked', 'task.assigned', 'task.ready', 'task.expired', 'task.released')
      ORDER BY p.id DESC LIMIT 1
    ) END AS previous,
    CASE WHEN ${"rootLabels"} = 1 AND e.message <> e.thread AND e.visibility = 0
      AND e.type IN ('message.posted', 'message.edited', 'message.deleted', 'labels.changed', 'task.created', 'task.claimed', 'task.completed', 'task.failed', 'task.canceled', 'task.reopened', 'task.needs_changed', 'task.blocked', 'task.unblocked', 'task.assigned', 'task.ready', 'task.expired', 'task.released') THEN (
      SELECT p.payload FROM events p
      WHERE p.org_id = ${"orgId"} AND p.board_id = ${"boardId"} AND p.thread = e.thread
        AND p.message = e.thread AND p.id < e.id AND p.visibility = 0
        AND p.type IN ('message.posted', 'message.edited', 'message.deleted', 'labels.changed', 'task.created', 'task.claimed', 'task.completed', 'task.failed', 'task.canceled', 'task.reopened', 'task.needs_changed', 'task.blocked', 'task.unblocked', 'task.assigned', 'task.ready', 'task.expired', 'task.released')
      ORDER BY p.id DESC LIMIT 1
    ) END AS root${projectedView}
    FROM ${source} b LEFT JOIN events e ON e.org_id = b.org_id AND e.board_id = b.id
      AND e.id > COALESCE(${"after"}, ${start}) AND e.id <= ${end}
      ${CHANNEL} ${THREAD}
      AND (${newestOnly} = 0 OR (
        ((e.visibility = 0 AND e.type IN ${feedTypes})
          OR (${"all"} = 1 AND e.visibility = 1 AND e.type IN ${bookkeepingTypes})
          OR (${"renewals"} = 1 AND e.visibility = 0 AND e.type = 'task.renewed'))
        AND (${"watchFailures"} = 1 OR e.type <> 'watch.failed') AND NOT ${DELETED_CHANNEL_HISTORY}
      ))
    ${joins}
    WHERE b.org_id = ${"orgId"} AND b.id = ${"boardId"}
    ORDER BY e.id ${direction} LIMIT ${"limit"}`;
  // Newest reads apply the boundary before LIMIT. Forward reads still advance across every scanned row.
  const visible = splice(page, DELETED_CHANNEL_HISTORY, newest ? sql`FALSE` : deletedChannelHistory);
  const generation = splice(visible, DELETED_CHANNEL_HISTORY, newest ? deletedChannelHistory : sql`FALSE`);
  return filtered ? splice(generation, BOUNDS, eventBounds) : generation;
}

function eventVariants(newest: boolean) {
  const page = eventPage(newest);
  const filtered = newest ? page : eventPage(false, true);
  const channel = splice(filtered, CHANNEL, exactChannel);
  const subtree = splice(filtered, CHANNEL, subtreeChannel);
  return {
    page,
    channel,
    subtree,
    thread: splice(filtered, THREAD, exactThread),
    channelThread: splice(channel, THREAD, exactThread),
    subtreeThread: splice(subtree, THREAD, exactThread),
  };
}

const forward = eventVariants(false);
const latest = eventVariants(true);

export const eventStatements = {
  readEvents: forward.page,
  readChannelEvents: forward.channel,
  readSubtreeEvents: forward.subtree,
  readThreadEvents: forward.thread,
  readChannelThreadEvents: forward.channelThread,
  readSubtreeThreadEvents: forward.subtreeThread,
  newestEvents: latest.page,
  newestChannelEvents: latest.channel,
  newestSubtreeEvents: latest.subtree,
  newestThreadEvents: latest.thread,
  newestChannelThreadEvents: latest.channelThread,
  newestSubtreeThreadEvents: latest.subtreeThread,
};

function eventStatement(filters: NonNullable<Filters>) {
  const variants = filters.last === undefined ? forward : latest;
  const thread = filters.thread !== undefined;
  if (filters.channel === undefined) return thread ? variants.thread : variants.page;
  if (filters.channel.endsWith("/")) return thread ? variants.subtreeThread : variants.subtree;
  return thread ? variants.channelThread : variants.channel;
}

type FeedEvent = MessagePosted | MessageEdited | MessageDeleted | LabelsChanged | TaskEvent;

/** An event's stored `view` (task, edit, labels, delete) answers like a stored message (see `parseMessage`). */
function storedPayload(payload: unknown): unknown {
  if (typeof payload !== "object" || payload === null || !("view" in payload)) return payload;
  const { view } = payload as { view: unknown };
  if (typeof view !== "object" || view === null) return payload;
  return { ...payload, view: storedMessage(view as Message) };
}

export function messageEvent(row: Row): FeedEvent {
  const common = {
    id: Number(row.id),
    at: Number(row.at),
    thread: Number(row.thread),
    message: Number(row.message),
    channel: String(row.channel),
    actor: String(row.actor),
    principal: String(row.principal),
    visibility: 0 as const,
  };
  const payload = storedPayload(JSON.parse(String(row.payload)));
  switch (row.type) {
    case "task.created":
    case "task.expired":
    case "task.released":
    case "task.canceled":
    case "task.ready":
    case "task.blocked":
    case "task.unblocked":
    case "task.assigned":
    case "task.needs_changed":
    case "task.reopened":
    case "task.failed":
    case "task.completed":
    case "task.renewed":
    case "task.claimed":
      return { ...common, type: row.type, payload } as TaskEvent;
  }
  if (row.type === "labels.changed")
    return { ...common, type: "labels.changed", payload: payload as LabelsChanged["payload"] };
  if (row.type === "message.deleted")
    return { ...common, type: "message.deleted", payload: payload as MessageDeleted["payload"] };
  return row.type === "message.edited"
    ? { ...common, type: "message.edited", payload: payload as MessageEdited["payload"] }
    : { ...common, type: "message.posted", payload: payload as MessagePosted["payload"] };
}

function watchFailedEvent(row: Row): WatchFailed {
  return {
    type: "watch.failed",
    id: Number(row.id),
    at: Number(row.at),
    thread: Number(row.thread),
    message: null,
    channel: String(row.channel),
    actor: String(row.actor),
    principal: String(row.principal),
    visibility: 0,
    payload: JSON.parse(String(row.payload)) as WatchFailed["payload"],
  };
}

/** A historical post keeps the filter fields in its payload; later changes store them in their view. */
function snapshot(payload: unknown): Parameters<typeof matchesEventMessage>[0] | undefined {
  if (typeof payload !== "string") return undefined;
  const state = JSON.parse(payload) as Parameters<typeof matchesEventMessage>[0] & {
    view?: Parameters<typeof matchesEventMessage>[0];
  };
  return state.view ?? state;
}

function bookkeepingEvent(row: Row): ActorSeen | ChannelCreated {
  const common = {
    id: Number(row.id),
    at: Number(row.at),
    thread: null,
    message: null,
    actor: String(row.actor),
    principal: String(row.principal),
    visibility: 1 as const,
  };
  const payload = JSON.parse(String(row.payload)) as unknown;
  return row.type === "actor.seen"
    ? { ...common, type: "actor.seen", channel: null, payload: payload as ActorSeen["payload"] }
    : {
        ...common,
        type: "channel.created",
        channel: String(row.channel),
        payload: payload as ChannelCreated["payload"],
      };
}

type Page = Awaited<ReturnType<BoardView["readEvents"]>>;
type Filters = Parameters<BoardView["readEvents"]>[1];
type Snapshot = Parameters<typeof matchesEventMessage>[0];

/** What one feed entry needs before its payload is parsed: a row, or an event a commit just appended. */
interface Entry {
  readonly type: string;
  readonly visibility: number;
  readonly channel: string | null;
}

/** Keep one entry if the feed serves it: bookkeeping only with `all`, a message event when a version matches. */
function feedEvent(
  entry: Entry,
  event: () => Page["events"][number],
  filters: EventFilters,
  all: boolean,
  renewals: boolean,
  root?: Snapshot,
  previous?: Snapshot,
): Page["events"] {
  if (entry.type === "watch.failed") {
    if (
      filters.labels?.length ||
      filters.text !== undefined ||
      filters.from !== undefined ||
      filters.authors !== undefined ||
      filters.mentions !== undefined ||
      !matchesEventChannel(String(entry.channel), filters.channel)
    )
      return [];
    const failure = event() as WatchFailed;
    return filters.thread === undefined || formatId(failure.thread) === filters.thread ? [failure] : [];
  }
  if (all && entry.visibility === 1 && (entry.type === "actor.seen" || entry.type === "channel.created"))
    return [event()];
  if (!isTailMessage(entry, renewals) || !matchesEventChannel(String(entry.channel), filters.channel)) return [];
  const message = event() as FeedEvent;
  return matchesTailEvent(message, filters, previous, root) ? [message] : [];
}

function filteredEvent(row: Row, filters: EventFilters, all: boolean, renewals: boolean): Page["events"] {
  if (row.channel_deleted) return [];
  const entry = { type: String(row.type), visibility: Number(row.visibility), channel: String(row.channel) };
  const build = () => {
    if (entry.type === "watch.failed") return watchFailedEvent(row);
    return entry.visibility === 1 ? bookkeepingEvent(row) : messageEvent(row);
  };
  const kept = feedEvent(entry, build, filters, all, renewals, snapshot(row.root), snapshot(row.previous));
  if (entry.type === "watch.failed" || kept.length === 0 || typeof row.current !== "string") return kept;
  return [{ ...(kept[0] as FeedEvent), current: parseMessage(row.current) }];
}

/** How a feed read scans: bookkeeping only for `all` without filters; earlier versions for history filters. */
function scanOf(filters: NonNullable<Filters>) {
  // Bookkeeping concerns no message, so any filter leaves it out (upstream `03-http.md`, "Event types").
  const all =
    filters.all === true &&
    [
      filters.channel,
      filters.thread,
      filters.labels?.length ? filters.labels : undefined,
      filters.text,
      filters.from,
      filters.authors,
      filters.mentions,
    ].every((value) => value === undefined);
  const history = filters.text !== undefined || filters.mentions !== undefined || Boolean(filters.labels?.length);
  return { all, history };
}

/**
 * The feed page a forward read from `page.after` scans right after this commit, from the committed events alone. A
 * newest read, a scan longer than one read's 200 rows, or a filter that needs an earlier version or the thread root
 * is left to the store.
 */
export function committedEvents(page: CommittedPage): CommittedEvents {
  return {
    after: page.after,
    head: page.head,
    read(filters = {}) {
      const { all, history } = scanOf(filters);
      if (filters.last !== undefined || history || page.events.length > FORWARD_LIMIT) return undefined;
      const events = page.events.flatMap((event) =>
        feedEvent(event, () => event as Page["events"][number], filters, all, filters.all === true),
      );
      return { head: page.head, cursor: page.head, events };
    },
  };
}

export function eventReads(db: Db, dialect: Dialect, scope: BoardScope): Pick<BoardView, "readEvents"> {
  return {
    async readEvents(after, filters = {}) {
      const { last } = filters;
      const selected = filters.channel === undefined ? undefined : channelFilter(filters.channel);
      const { all, history } = scanOf(filters);
      // Like upstream's local feed, bound the lookback when filtering historical payloads.
      const limit =
        last === undefined
          ? FORWARD_LIMIT
          : history || filters.from !== undefined || filters.authors !== undefined
            ? NEWEST_LOOKBACK
            : last;
      const rows = await query(db, dialect, eventStatement(filters), {
        orgId: scope.orgId,
        boardId: scope.boardId,
        after: last === undefined ? (after ?? null) : null,
        channel: selected?.channel ?? null,
        prefix: filters.channel ?? null,
        thread: filters.thread ?? null,
        limit,
        history: history ? 1 : 0,
        watchFailures: !history && filters.from === undefined && filters.authors === undefined ? 1 : 0,
        rootLabels: filters.labels?.length ? 1 : 0,
        all: all ? 1 : 0,
        renewals: filters.all === true ? 1 : 0,
      });
      const first = rows[0];
      if (!first) throw new Error("the scoped board is missing");
      const head = Number(first.head);
      const cursor = Number(first.scan_cursor ?? rows.at(-1)?.id ?? head);
      const events = rows.flatMap((row) => filteredEvent(row, filters, all, filters.all === true));
      if (last === undefined) return { head, cursor, events };
      return { head, cursor: head, events: events.slice(0, last).reverse() };
    },
  };
}
