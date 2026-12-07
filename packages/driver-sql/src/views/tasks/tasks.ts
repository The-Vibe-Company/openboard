import type { Message } from "@openboard/contract";
import { NEEDS_WALK_MAX } from "@openboard/core";
import type { BoardKeys, BoardTaskReads, BoardTaskWriter } from "@openboard/ports";
import type { Db, Dialect, Row } from "../../db.ts";
import { type Fragment, query, sql } from "../../sql.ts";
import { splice } from "../threads.ts";
import {
  ACTIVE_CHANNEL,
  activeTaskChannel,
  expiredTaskClaim,
  matchesTaskLabels,
  oneChannel,
  subtreeChannels,
  type TaskChannels,
  unionTaskProbes,
} from "./filters.ts";

export const needIds = {
  fragment: ({ name }: Dialect) =>
    name === "sqlite" ? "json_each(input.ids)" : "jsonb_array_elements_text(input.ids::jsonb)",
};

const readRules: Fragment = {
  fragment: ({ name }) => (name === "sqlite" ? "json_each(rules.data)" : "jsonb_array_elements(rules.data::jsonb)"),
};

const CHANNELS: Fragment = { fragment: () => "" };
const LABELS: Fragment = { fragment: () => "" };
const PRIORITY: Fragment = { fragment: () => "" };
const STATE: Fragment = { fragment: () => "" };
const EXPIRY: Fragment = { fragment: () => "" };
const PROBES: Fragment = { fragment: () => "" };
const ASSIGNED: Fragment = { fragment: () => "" };
const SHARED: Fragment = { fragment: () => "" };

const assignedTask = sql`t.for_actor = ${"actor"} AND t.owner = ${"principal"}`;
const ownTask = sql`t.for_actor IS NULL AND t.owner = ${"principal"}`;
const sharedTask = sql<"principal" | "boardId">`t.for_actor IS NULL AND t.owner IN (
  SELECT CAST(${"principal"} AS TEXT)
  UNION ALL
  SELECT owner.value FROM input CROSS JOIN ${needIds} AS owner WHERE input.board_id = ${"boardId"}
)`;
const expiredReady = splice(
  sql`t.state = 'claimed' AND ${EXPIRY} AND t.blocked_reason IS NULL`,
  EXPIRY,
  expiredTaskClaim,
);

function readyTaskProbe(
  channels: TaskChannels,
  priority: typeof assignedTask | typeof sharedTask | typeof ownTask,
  filtered: boolean,
) {
  const probe = splice(
    sql`SELECT board_id, id FROM (
    SELECT t.board_id, t.id FROM tasks AS t
    WHERE t.org_id = ${"orgId"} AND t.board_id = ${"boardId"} AND t.root_deleted = 0
      AND ${CHANNELS} AND ${ACTIVE_CHANNEL} AND ${PRIORITY} AND ${STATE} ${LABELS}
    ORDER BY t.id LIMIT 1
  ) AS candidate WHERE board_id = ${"boardId"}`,
    ACTIVE_CHANNEL,
    activeTaskChannel,
  );
  const scoped = splice(
    splice(splice(probe, CHANNELS, channels), PRIORITY, priority),
    LABELS,
    filtered ? matchesTaskLabels : sql``,
  );
  const probes = unionTaskProbes(splice(scoped, STATE, sql`t.state = 'ready'`), splice(scoped, STATE, expiredReady));
  return splice(sql`SELECT MIN(id) FROM (${PROBES}) AS candidates WHERE board_id = ${"boardId"}`, PROBES, probes);
}

/** Evaluate the shared queue only when neither stored state supplies an assigned task. */
function readyTask(channels: TaskChannels, filtered: boolean, shared = false) {
  const statement = sql`WITH input AS (SELECT CAST(${"owners"} AS TEXT) AS ids, CAST(${"boardId"} AS BIGINT) AS board_id)
    SELECT b.head, root.view FROM boards b
    LEFT JOIN messages AS root ON root.board_id = b.id AND root.id = COALESCE((${ASSIGNED}), (${SHARED}))
    WHERE b.org_id = ${"orgId"} AND b.id = ${"boardId"}`;
  return splice(
    splice(statement, ASSIGNED, readyTaskProbe(channels, assignedTask, filtered)),
    SHARED,
    readyTaskProbe(channels, shared ? sharedTask : ownTask, filtered),
  );
}

const sharedReads = {
  channel: [readyTask(oneChannel, false, true), readyTask(oneChannel, true, true)],
  subtree: [readyTask(subtreeChannels, false, true), readyTask(subtreeChannels, true, true)],
} as const;

export const taskReadStatements = {
  nextSharedTask: sharedReads.channel[0],
  nextSharedSubtreeTaskWithLabels: sharedReads.subtree[1],
  nextReadyTask: readyTask(oneChannel, false),
  nextReadySubtreeTask: readyTask(subtreeChannels, false),
  nextReadyTaskWithLabels: readyTask(oneChannel, true),
  nextReadySubtreeTaskWithLabels: readyTask(subtreeChannels, true),
  taskBatch: sql<"orgId" | "boardId" | "principal" | "id">`WITH input AS (
    SELECT digest, tasks AS ids FROM task_batches
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND principal = ${"principal"} AND id = ${"id"}
  )
    SELECT input.digest, input.ids, m.id, m.view FROM input CROSS JOIN ${needIds} AS root
    JOIN messages m ON m.id = CAST(root.value AS BIGINT)
    WHERE m.org_id = ${"orgId"} AND m.board_id = ${"boardId"}`,
  taskClaimProof: sql`SELECT claim_token, claim_until FROM tasks
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND id = ${"id"}`,
  taskNeeds: sql<"ids" | "orgId" | "boardId">`WITH input AS (SELECT CAST(${"ids"} AS TEXT) AS ids)
    SELECT m.view FROM input CROSS JOIN ${needIds} AS need
    JOIN messages m ON m.id = CAST(need.value AS BIGINT)
    JOIN tasks t ON t.org_id = m.org_id AND t.board_id = m.board_id AND t.id = m.id
    WHERE m.org_id = ${"orgId"} AND m.board_id = ${"boardId"}`,
  walkTaskNeeds: sql<
    "ids" | "orgId" | "boardId" | "readRules" | "target" | "everywhere" | "limit"
  >`WITH RECURSIVE input AS (SELECT CAST(${"ids"} AS TEXT) AS ids),
    walk(org_id, id) AS (
      SELECT t.org_id, t.id FROM input CROSS JOIN ${needIds} AS need
      JOIN tasks t ON t.id = CAST(need.value AS BIGINT)
      WHERE t.org_id = ${"orgId"} AND t.board_id = ${"boardId"}
      UNION
      SELECT t.org_id, e.needs FROM walk
      JOIN tasks t ON t.org_id = walk.org_id AND t.id = walk.id
      JOIN task_needs e ON e.board_id = t.board_id AND e.task = t.id AND (e.org_id = t.org_id OR e.org_id IS NULL)
      WHERE t.org_id = ${"orgId"} AND t.board_id = ${"boardId"}
        AND walk.id <> ${"target"} AND (t.state <> 'completed' OR (
          ${"everywhere"} = 0 AND COALESCE((
            SELECT CAST(rule.value ->> 2 AS INTEGER)
            FROM (SELECT CAST(${"readRules"} AS TEXT) AS data) AS rules CROSS JOIN ${readRules} AS rule
            WHERE t.board_id = ${"boardId"} AND (
              rule.value ->> 0 IS NULL OR rule.value ->> 0 = t.channel
              OR rule.value ->> 1 = substr(t.channel, 1, length(rule.value ->> 1))
            )
            ORDER BY CASE WHEN rule.value ->> 0 IS NULL THEN 2 WHEN rule.value ->> 1 IS NULL THEN 0 ELSE 1 END,
              length(rule.value ->> 1) DESC
            LIMIT 1
          ), 0) = 0
        ))
    )
    SELECT id FROM walk WHERE org_id = ${"orgId"} LIMIT ${"limit"}`,
  taskDependants: sql`SELECT CASE WHEN t.state = 'waiting' AND t.waiting_on = 1 THEN m.view END AS view
    FROM task_needs n
    JOIN tasks t ON t.org_id = n.org_id AND t.board_id = n.board_id AND t.id = n.task
    JOIN messages m ON m.org_id = t.org_id AND m.board_id = t.board_id AND m.id = t.id
    WHERE n.org_id = ${"orgId"} AND n.board_id = ${"boardId"} AND n.needs = ${"id"}
    ORDER BY n.task`,
  taskRoot: sql`SELECT m.view FROM tasks t
    JOIN messages m ON m.org_id = t.org_id AND m.board_id = t.board_id AND m.id = t.id
    WHERE t.org_id = ${"orgId"} AND t.board_id = ${"boardId"} AND t.id = ${"id"}`,
};

export function taskReads(
  db: Db,
  dialect: Dialect,
  keys: BoardKeys,
): Pick<BoardTaskReads, "taskRoot" | "taskBatch" | "nextReadyTask"> {
  return {
    async nextReadyTask({ under, labels = [], from = [], ...input }) {
      const { nextReadyTask, nextReadySubtreeTask, nextReadyTaskWithLabels, nextReadySubtreeTaskWithLabels } =
        taskReadStatements;
      const [plain, filtered] =
        under === undefined
          ? [nextReadyTask, nextReadyTaskWithLabels]
          : [nextReadySubtreeTask, nextReadySubtreeTaskWithLabels];
      const shared = sharedReads[under === undefined ? "channel" : "subtree"];
      const statement = from.length ? shared[labels.length ? 1 : 0] : labels.length ? filtered : plain;
      const [row] = await query(db, dialect, statement, {
        ...keys,
        ...input,
        under: under ?? null,
        labels: JSON.stringify(labels),
        owners: JSON.stringify(from),
      });
      if (!row) throw new Error("the scoped board is missing");
      return { head: Number(row.head), task: row.view === null ? null : (JSON.parse(String(row.view)) as Message) };
    },
    async taskBatch(principal, id) {
      const rows = await query(db, dialect, taskReadStatements.taskBatch, { ...keys, principal, id });
      const [first] = rows;
      if (!first) return null;
      const byId = new Map(rows.map((row) => [String(row.id), JSON.parse(String(row.view)) as Message]));
      const roots = (JSON.parse(String(first.ids)) as string[]).map((root) => {
        const message = byId.get(root);
        if (!message) throw new Error("missing stored batch root");
        return message;
      });
      return { digest: String(first.digest), roots };
    },
    async taskRoot(id) {
      const [row] = await query(db, dialect, taskReadStatements.taskRoot, { ...keys, id });
      return row ? (JSON.parse(String(row.view)) as Message) : null;
    },
  };
}

export function taskWriter(
  db: Db,
  dialect: Dialect,
  keys: BoardKeys,
  preloadedProof: (id: number) => Row | undefined,
): BoardTaskWriter {
  return {
    ...taskReads(db, dialect, keys),
    async taskNeeds(ids) {
      if (ids.length === 0) return [];
      const rows = await query(db, dialect, taskReadStatements.taskNeeds, { ...keys, ids: JSON.stringify(ids) });
      return rows.map((row) => JSON.parse(String(row.view)) as Message);
    },
    async walkTaskNeeds(ids, target, read) {
      if (!ids.length) return [];
      // Hidden completed tasks must still be traversed so the outcome cannot disclose their state.
      const rows = await query(db, dialect, taskReadStatements.walkTaskNeeds, {
        ...keys,
        ids: JSON.stringify(ids),
        target,
        everywhere: read === "all" ? 1 : 0,
        readRules: JSON.stringify(read === "all" ? [] : read),
        limit: NEEDS_WALK_MAX + 1,
      });
      return rows.map(({ id }) => Number(id));
    },
    async taskDependants(id) {
      const preloaded = preloadedProof(id);
      if (preloaded && !preloaded.has_dependants) return { any: false, ready: [] };
      const rows = await query(db, dialect, taskReadStatements.taskDependants, { ...keys, id });
      return {
        any: rows.length > 0,
        ready: rows.flatMap((row) => (row.view == null ? [] : [JSON.parse(String(row.view)) as Message])),
      };
    },
    async taskClaimProof(id) {
      const row =
        preloadedProof(id) ?? (await query(db, dialect, taskReadStatements.taskClaimProof, { ...keys, id }))[0];
      return row?.claim_token == null || row.claim_until == null
        ? null
        : { hash: row.claim_token as Uint8Array, until: Number(row.claim_until) };
    },
  };
}
