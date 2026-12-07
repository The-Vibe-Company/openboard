import { OPEN_TASK_STATES } from "@openboard/core";
import type { BoardScope, BoardTaskReads, TaskCountQuery } from "@openboard/ports";
import type { Db, Dialect } from "../../db.ts";
import { type Fragment, query, sql } from "../../sql.ts";
import { splice } from "../threads.ts";
import { taskAssignee, taskOwner } from "./actors.ts";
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

const CHANNELS: Fragment = { fragment: () => "" };
const ROOT: Fragment = { fragment: () => "" };
const STATE: Fragment = { fragment: () => "" };
const EXPIRY: Fragment = { fragment: () => "" };
const FILTERS: Fragment = { fragment: () => "" };
const LABELS: Fragment = { fragment: () => "" };
const OWNER: Fragment = { fragment: () => "" };
const ASSIGNEE: Fragment = { fragment: () => "" };
const COUNTS: Fragment = { fragment: () => "" };

function taskCounts(channels: TaskChannels, filters: TaskCountQuery = {}) {
  const empty = sql``;
  const predicates = splice(
    splice(
      splice(sql`${LABELS} ${OWNER} ${ASSIGNEE}`, LABELS, filters.labels?.length ? matchesTaskLabels : empty),
      OWNER,
      filters.owner === undefined ? empty : taskOwner,
    ),
    ASSIGNEE,
    filters.for === undefined ? empty : taskAssignee,
  );
  const grouped = splice(
    splice(
      sql`SELECT t.state AS effective_state, COUNT(*) AS total
    FROM tasks AS t WHERE t.board_id = ${"boardId"} AND ${CHANNELS} AND ${ACTIVE_CHANNEL} AND ${ROOT} ${STATE} ${FILTERS}
    GROUP BY t.state`,
      FILTERS,
      predicates,
    ),
    ACTIVE_CHANNEL,
    activeTaskChannel,
  );
  const stored = splice(splice(grouped, ROOT, liveTaskRoot), STATE, sql`AND t.state <> 'claimed'`);
  const deleted = splice(splice(grouped, ROOT, deletedTerminalRoot), STATE, sql``);
  const claims = splice(
    splice(
      splice(
        sql`SELECT CASE WHEN ${EXPIRY}
      THEN CASE WHEN t.blocked_reason IS NULL THEN 'ready' ELSE 'blocked' END
      ELSE t.state END AS effective_state, COUNT(*) AS total
    FROM tasks AS t WHERE t.board_id = ${"boardId"} AND ${CHANNELS} AND ${ACTIVE_CHANNEL} AND t.root_deleted = 0 AND t.state = 'claimed' ${FILTERS}
    GROUP BY effective_state`,
        FILTERS,
        predicates,
      ),
      EXPIRY,
      expiredTaskClaim,
    ),
    ACTIVE_CHANNEL,
    activeTaskChannel,
  );
  // Separate the prefix from exact equality so Postgres can count both via index-only scans.
  const live =
    channels === subtreeChannels
      ? unionTaskProbes(
          splice(stored, CHANNELS, oneChannel),
          splice(stored, CHANNELS, sql`t.channel LIKE ${"under"} ESCAPE '\\' AND t.channel <> ${"channel"}`),
        )
      : splice(stored, CHANNELS, channels);
  const claimed = splice(claims, CHANNELS, channels);
  const terminal = splice(deleted, CHANNELS, channels);
  return splice(
    sql`SELECT counts.effective_state, SUM(counts.total) AS total
    FROM boards CROSS JOIN (${COUNTS}) AS counts
    WHERE boards.id = ${"boardId"} AND boards.org_id = ${"orgId"} GROUP BY counts.effective_state`,
    COUNTS,
    unionTaskProbes(unionTaskProbes(live, claimed), terminal),
  );
}

export const taskCountStatements = {
  countBoardTasks: taskCounts(everyChannel),
  countChannelTasks: taskCounts(oneChannel),
  countSubtreeTasks: taskCounts(subtreeChannels),
  countFilteredTasks: taskCounts(everyChannel, { labels: [["key"]], owner: "", for: "" }),
};

const countByScope = {
  board: { channels: everyChannel, unfiltered: taskCountStatements.countBoardTasks },
  channel: { channels: oneChannel, unfiltered: taskCountStatements.countChannelTasks },
  subtree: { channels: subtreeChannels, unfiltered: taskCountStatements.countSubtreeTasks },
};

export function taskCountReads(
  db: Db,
  dialect: Dialect,
  scope: BoardScope,
  clock: () => number,
): Pick<BoardTaskReads, "countTasks"> {
  return {
    async countTasks({ channel, under, labels, owner, for: assignee }) {
      const { channels, unfiltered } = countByScope[taskChannelScope(channel, under)];
      const statement =
        labels?.length || owner !== undefined || assignee !== undefined
          ? taskCounts(channels, { labels, owner, for: assignee })
          : unfiltered;
      const rows = await query(db, dialect, statement, {
        boardId: scope.boardId,
        orgId: scope.orgId,
        channel: channel ?? null,
        under: under ?? null,
        labels: JSON.stringify(labels ?? []),
        owner: owner ?? null,
        ownerHandle: owner?.toLowerCase() ?? null,
        assignee: assignee ?? null,
        assigneeHandle: assignee?.toLowerCase() ?? null,
        now: clock(),
      });
      const totals = new Map(rows.map((row) => [row.effective_state, Number(row.total)]));
      return {
        open: OPEN_TASK_STATES.reduce((total, state) => total + (totals.get(state) ?? 0), 0),
        waiting: totals.get("waiting") ?? 0,
        ready: totals.get("ready") ?? 0,
        claimed: totals.get("claimed") ?? 0,
        blocked: totals.get("blocked") ?? 0,
        completed: totals.get("completed") ?? 0,
        failed: totals.get("failed") ?? 0,
        canceled: totals.get("canceled") ?? 0,
        all: rows.reduce((total, row) => total + Number(row.total), 0),
      };
    },
  };
}
