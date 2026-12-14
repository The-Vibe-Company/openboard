import type { Task } from "@openboard/contract";
import { effectiveTask } from "@openboard/core";
import type { BoardScope, BoardTaskReads, TaskListQuery } from "@openboard/ports";
import type { Db, Dialect } from "../../db.ts";
import { type Fragment, query, type Statement, sql } from "../../sql.ts";
import { splice } from "../threads.ts";
import { taskAssignee, taskAuthor, taskAuthorJoin, taskOwner } from "./actors.ts";
import {
  ACTIVE_CHANNEL,
  activeTaskChannel,
  deletedTerminalRoot,
  everyChannel,
  expiredTaskClaim,
  liveTaskRoot,
  matchesTaskLabels,
  oneChannel,
  subtreeChannels,
  type TaskChannels,
  taskChannelScope,
  unionTaskProbes,
} from "./filters.ts";
import { parseMessage } from "../messages/view.ts";

function bindStates(states: readonly string[]) {
  const requested = (state: Task["state"]) => (states.includes(state) ? state : null);
  const ready = requested("ready");
  const blocked = requested("blocked");
  const claimed = requested("claimed");
  return {
    waiting: requested("waiting"),
    ready,
    blocked,
    completed: requested("completed"),
    failed: requested("failed"),
    canceled: requested("canceled"),
    storedClaimed: claimed ?? (ready || blocked ? "claimed" : null),
    claimed,
  };
}

const storedStates = ["waiting", "ready", "blocked", "completed", "failed", "canceled", "storedClaimed"] as const;
type StoredState = (typeof storedStates)[number];
const empty = sql``;
const CHANNELS: Fragment = { fragment: () => "" };
const ROOT: Fragment = { fragment: () => "" };
const STATES: Fragment = { fragment: () => "" };
const EXPIRY: Fragment = { fragment: () => "" };
const ROOT_JOIN: Fragment = { fragment: () => "" };
const FILTERS: Fragment = { fragment: () => "" };
const LABEL_POSTINGS: Fragment = { fragment: () => "" };
const PAGE: Fragment = { fragment: () => "" };
const PROBES: Fragment = { fragment: () => "" };
const FILTER: Fragment = { fragment: () => "" };
const optionalNeeds = sql`AND t.id IN (
  SELECT task FROM task_needs
  WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND needs = CAST(${"needs"} AS BIGINT)
)`;
// Bound common labels before the per-task checks, using the same cutoff as thread search.
const labelPostings = sql`label_postings AS MATERIALIZED (
  SELECT board_id, message FROM terms WHERE board_id = ${"boardId"}
    AND term = 'label:' || CAST(${"labelKey"} AS TEXT)
    AND (CAST(${"labelValue"} AS TEXT) IS NULL OR value = ${"labelValue"})
  LIMIT 513
),`;
const labelProbe = sql`AND ((SELECT COUNT(*) FROM label_postings WHERE board_id = ${"boardId"}) = 513
  OR t.id IN (SELECT message FROM label_postings WHERE board_id = ${"boardId"}))`;
const anyState = sql`t.state IN (
  ${"waiting"}, ${"ready"}, ${"blocked"}, ${"completed"}, ${"failed"}, ${"canceled"}, ${"storedClaimed"}
)`;
const effectiveState = splice(
  sql`AND (t.state <> 'claimed' OR (
  (t.claim_until IS NULL OR t.claim_until > CAST(${"now"} AS BIGINT)) AND CAST(${"claimed"} AS TEXT) IS NOT NULL
) OR (
  ${EXPIRY} AND (
    (t.blocked_reason IS NULL AND CAST(${"ready"} AS TEXT) IS NOT NULL)
    OR (t.blocked_reason IS NOT NULL AND CAST(${"blocked"} AS TEXT) IS NOT NULL)
  )
))`,
  EXPIRY,
  expiredTaskClaim,
);

// The SQLite rendering of text_pattern_ops is NOCASE. Keep exact channel equality as well.
const sqliteChannel: Fragment = { fragment: ({ name }) => (name === "sqlite" ? " COLLATE NOCASE" : "") };
const indexedChannel = sql`t.channel${sqliteChannel} = ${"channel"} AND t.channel = ${"channel"}`;
// Without statistics, SQLite favors the cursor range over both the state and prefix indexes.
const subtreeCursor: Fragment = { fragment: ({ name }) => (name === "sqlite" ? "+t.id" : "t.id") };
const taskId: Fragment = { fragment: () => "t.id" };
const noIndex: Fragment = { fragment: () => "" };
const channelIndex: Fragment = {
  fragment: ({ name }) => (name === "sqlite" ? " INDEXED BY tasks_board_channel_state_active" : ""),
};
const boardIndex: Fragment = {
  fragment: ({ name }) => (name === "sqlite" ? " INDEXED BY tasks_board_state_active" : ""),
};

function taskProbe(channels: TaskChannels, latest: boolean, deleted: boolean, state?: StoredState) {
  const order: Fragment = { fragment: () => (latest ? "t.active DESC, t.id DESC" : "t.id") };
  const index =
    !latest || deleted || channels === subtreeChannels ? noIndex : channels === oneChannel ? channelIndex : boardIndex;
  const cursor = latest && channels === subtreeChannels ? subtreeCursor : taskId;
  const probe = splice(
    sql`SELECT board_id, id, active FROM (
    SELECT t.board_id, t.id, t.active FROM tasks AS t${index} ${ROOT_JOIN}
    WHERE t.board_id = ${"boardId"} AND ${CHANNELS} AND ${ACTIVE_CHANNEL} AND ${ROOT} AND ${cursor} > CAST(${"after"} AS BIGINT)
      AND ${STATES} ${FILTERS}
    ORDER BY ${order} LIMIT CAST(${"limit"} AS BIGINT)
  ) AS probe WHERE board_id = ${"boardId"}`,
    ACTIVE_CHANNEL,
    activeTaskChannel,
  );
  const stateFilter = state === undefined ? anyState : sql`t.state = ${state}`;
  const effective =
    state === undefined || state === "storedClaimed"
      ? splice(splice(sql`${STATES} ${FILTER}`, STATES, stateFilter), FILTER, effectiveState)
      : stateFilter;
  const scoped = splice(
    splice(splice(probe, ROOT, deleted ? deletedTerminalRoot : liveTaskRoot), STATES, effective),
    CHANNELS,
    latest && !deleted && channels === oneChannel ? indexedChannel : channels,
  );
  return scoped;
}

/** Bound each stored state before merging an activity page or a page filtered by owner or assignee. */
function taskPage(channels: TaskChannels, latest: boolean, byState: boolean) {
  const order: Fragment = { fragment: () => (latest ? "active DESC, id DESC" : "id") };
  const live = byState
    ? storedStates.map((state) => taskProbe(channels, latest, false, state))
    : [taskProbe(channels, false, false)];
  const deleted = byState
    ? [taskProbe(channels, latest, true, "completed"), taskProbe(channels, latest, true, "canceled")]
    : [taskProbe(channels, false, true)];
  const probes = [...live, ...deleted].reduce(unionTaskProbes);
  return splice(
    sql`SELECT board_id, id, active FROM (${PROBES}) AS probes
    WHERE board_id = ${"boardId"} ORDER BY ${order} LIMIT CAST(${"limit"} AS BIGINT)`,
    PROBES,
    probes,
  );
}

function taskList(channels: TaskChannels, latest = false, byState = latest) {
  const order: Fragment = { fragment: () => (latest ? "page.active, page.id" : "page.id") };
  return splice(
    sql`WITH ${LABEL_POSTINGS} page AS (${PAGE})
    SELECT boards.head, page.id, root.view, root.replies, reply.view AS last_view
    FROM boards LEFT JOIN page ON page.board_id = boards.id
    LEFT JOIN messages AS root ON root.board_id = boards.id AND root.id = page.id
    LEFT JOIN messages AS reply ON reply.board_id = boards.id AND reply.id = root.last_reply
    WHERE boards.id = ${"boardId"} AND boards.org_id = ${"orgId"}
    ORDER BY ${order}`,
    PAGE,
    taskPage(channels, latest, byState),
  );
}

type FilterParam = (
  | typeof optionalNeeds
  | typeof matchesTaskLabels
  | typeof labelProbe
  | typeof taskOwner
  | typeof taskAssignee
  | typeof taskAuthor
)["slots"][number] &
  string;

function withTaskFilters<K extends string>(
  statement: Statement<K>,
  filters: Pick<TaskListQuery, "by" | "owner" | "for" | "labels" | "needs">,
) {
  const labelled = !!filters.labels?.length;
  const clauses = [
    filters.needs === undefined ? empty : optionalNeeds,
    labelled ? labelProbe : empty,
    labelled ? matchesTaskLabels : empty,
    filters.owner === undefined ? empty : taskOwner,
    filters.for === undefined ? empty : taskAssignee,
    filters.by === undefined ? empty : taskAuthor,
  ];
  const predicate = clauses.reduce<Statement<FilterParam>>(
    (left, right) => splice(splice(sql<FilterParam>`${FILTERS} ${FILTER}`, FILTERS, left), FILTER, right),
    empty,
  );
  const withAuthor = spliceAll(statement, ROOT_JOIN, filters.by === undefined ? empty : taskAuthorJoin);
  const withPostings = spliceAll(withAuthor, LABEL_POSTINGS, labelled ? labelPostings : empty);
  const filtered = spliceAll(withPostings, FILTERS, predicate);
  return filters.needs !== undefined || filters.owner !== undefined || filters.for !== undefined
    ? spliceAll(spliceAll(filtered, channelIndex, empty), boardIndex, empty)
    : filtered;
}

function spliceAll<K extends string, L extends string>(
  statement: Statement<K>,
  marker: Fragment,
  replacement: Statement<L>,
) {
  let result: Statement<K | L> = statement;
  while (result.slots.includes(marker)) result = splice(result, marker, replacement);
  return result;
}

const lists = {
  board: [taskList(everyChannel), taskList(everyChannel, true)],
  channel: [taskList(oneChannel), taskList(oneChannel, true)],
  subtree: [taskList(subtreeChannels), taskList(subtreeChannels, true)],
} as const;

const byActor = {
  board: taskList(everyChannel, false, true),
  channel: taskList(oneChannel, false, true),
  subtree: taskList(subtreeChannels, false, true),
};

const allFilters = { needs: 0, labels: [["key"]], owner: "", for: "", by: "" } as const;

export const taskListStatements = {
  listTasks: withTaskFilters(lists.channel[0], {}),
  listSubtreeTasks: withTaskFilters(lists.subtree[0], {}),
  listBoardTasks: withTaskFilters(lists.board[0], {}),
  listLatestTasks: withTaskFilters(lists.channel[1], {}),
  listLatestSubtreeTasks: withTaskFilters(lists.subtree[1], {}),
  listLatestBoardTasks: withTaskFilters(lists.board[1], {}),
  listFilteredTasks: withTaskFilters(byActor.channel, allFilters),
};

const unfilteredLists = {
  board: [taskListStatements.listBoardTasks, taskListStatements.listLatestBoardTasks],
  channel: [taskListStatements.listTasks, taskListStatements.listLatestTasks],
  subtree: [taskListStatements.listSubtreeTasks, taskListStatements.listLatestSubtreeTasks],
} as const;

export function taskListReads(
  db: Db,
  dialect: Dialect,
  scope: BoardScope,
  clock: () => number,
): Pick<BoardTaskReads, "listTasks"> {
  return {
    async listTasks({
      channel,
      under,
      states,
      labels = [],
      by,
      owner,
      for: assignee,
      needs,
      after = 0,
      latest,
      limit,
    }) {
      const now = clock();
      const scopeName = taskChannelScope(channel, under);
      const list =
        !latest && (owner !== undefined || assignee !== undefined)
          ? byActor[scopeName]
          : lists[scopeName][latest ? 1 : 0];
      const statement =
        labels.length || by !== undefined || owner !== undefined || assignee !== undefined || needs !== undefined
          ? withTaskFilters(list, { labels, by, owner, for: assignee, needs })
          : unfilteredLists[scopeName][latest ? 1 : 0];
      const [labelKey, values] = labels[0] ?? [];
      const rows = await query(db, dialect, statement, {
        boardId: scope.boardId,
        orgId: scope.orgId,
        channel: channel ?? null,
        under: under ?? null,
        ...bindStates(states),
        labels: JSON.stringify(labels),
        labelKey: labelKey ?? null,
        labelValue: values?.length === 1 ? (values[0] ?? null) : null,
        owner: owner ?? null,
        ownerHandle: owner?.toLowerCase() ?? null,
        assignee: assignee ?? null,
        assigneeHandle: assignee?.toLowerCase() ?? null,
        author: by ?? null,
        authorHandle: by?.toLowerCase() ?? null,
        needs: needs ?? null,
        after,
        limit,
        now,
      });
      const tasks = rows
        .filter((row) => row.view != null)
        .map((row) => ({
          message: effectiveTask(parseMessage(row.view), now),
          replies: Number(row.replies),
          last: row.last_view == null ? null : parseMessage(row.last_view),
        }));
      return { tasks, head: Number(rows[0]?.head ?? 0) };
    },
  };
}
