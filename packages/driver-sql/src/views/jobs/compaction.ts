import type { BoardKeys, CompactionCursor, PlatformView } from "@openboard/ports";
import type { Db, Dialect } from "../../db.ts";
import { type Fragment, query, type Statement, sql } from "../../sql.ts";
import { splice } from "../threads.ts";

const batchSize = 1000;
const skipLocked: Fragment = {
  fragment: ({ name }) => (name === "postgres" ? " FOR UPDATE OF candidate SKIP LOCKED" : ""),
};
const sightings: Fragment = { fragment: () => "candidate.type = 'actor.seen' AND candidate.visibility = 1" };
const renewals: Fragment = { fragment: () => "candidate.type = 'task.renewed' AND candidate.visibility = 0" };
const SUPERSEDED: Fragment = { fragment: () => "" };
const candidateDay: Fragment = {
  fragment: () => "(candidate.at - (candidate.at % 86400000 + 86400000) % 86400000)",
};

export const compactionDiscovery = {
  compactionBoards: sql`SELECT b.id, b.org_id FROM boards b JOIN orgs o ON o.id = b.org_id
    WHERE b.id > ${"after"} AND b.deleted_at IS NULL AND o.deleted_at IS NULL
    ORDER BY b.id LIMIT ${"limit"}`,
};

function compactionWindow(kind: Fragment) {
  return sql`SELECT candidate.at, candidate.id FROM events candidate
    WHERE candidate.org_id = ${"orgId"} AND candidate.board_id = ${"boardId"}
    AND ${kind} AND candidate.at < ${"cutoff"}
    AND (candidate.at, candidate.id) > (${"afterAt"}, ${"afterId"})
    ORDER BY candidate.at, candidate.id LIMIT 1 OFFSET ${"offset"}`;
}

function compactEvents(kind: Fragment, superseded: Statement<"orgId" | "boardId">) {
  const statement = sql`WITH picked AS MATERIALIZED (
    SELECT candidate.board_id, candidate.id FROM events candidate
    LEFT JOIN shipping s ON s.org_id = candidate.org_id AND s.board_id = candidate.board_id
    WHERE candidate.org_id = ${"orgId"} AND candidate.board_id = ${"boardId"}
      AND ${kind}
      AND (candidate.at, candidate.id) > (${"afterAt"}, ${"afterId"})
      AND (candidate.at, candidate.id) <= (${"endAt"}, ${"endId"})
      AND candidate.at < ${"cutoff"} AND (${"requiresShipping"} = 0 OR candidate.id <= s.shipped)
      AND NOT EXISTS (SELECT 1 FROM usage_pending_days u WHERE u.org_id = ${"orgId"}
        AND u.job_key = CAST(${candidateDay} AS TEXT))
      AND ${SUPERSEDED}
    ORDER BY candidate.at, candidate.id LIMIT ${"limit"}${skipLocked}
  )
  DELETE FROM events WHERE org_id = ${"orgId"} AND board_id = ${"boardId"}
    AND id IN (SELECT candidate.id FROM picked candidate WHERE candidate.board_id = ${"boardId"}) RETURNING id`;
  return splice(statement, SUPERSEDED, superseded);
}

export const compactionStatements = {
  compactionWindow: compactionWindow(sightings),
  compactActorSightings: compactEvents(
    sightings,
    sql`candidate.id > (SELECT earlier.id FROM events earlier WHERE earlier.org_id = ${"orgId"} AND earlier.board_id = ${"boardId"}
        AND earlier.type = 'actor.seen' AND earlier.visibility = 1 AND earlier.actor = candidate.actor
        ORDER BY earlier.id LIMIT 1)
      AND candidate.id < (SELECT later.id FROM events later WHERE later.org_id = ${"orgId"} AND later.board_id = ${"boardId"}
        AND later.type = 'actor.seen' AND later.visibility = 1 AND later.actor = candidate.actor
        ORDER BY later.id DESC LIMIT 1)`,
  ),
  taskRenewalWindow: compactionWindow(renewals),
  compactTaskRenewals: compactEvents(
    renewals,
    // A later renewal replaces the lease deadline and root view. A terminal transition
    // clears the lease and replaces the view, even when there is no later renewal.
    sql`(EXISTS (SELECT 1 FROM events later WHERE later.org_id = ${"orgId"} AND later.board_id = ${"boardId"}
        AND later.type = 'task.renewed' AND later.visibility = 0 AND later.thread = candidate.thread
        AND later.id > candidate.id)
      OR (SELECT t.state FROM tasks t WHERE t.org_id = ${"orgId"} AND t.board_id = ${"boardId"}
        AND t.id = candidate.thread) IN ('completed', 'failed', 'canceled'))
      AND (SELECT 1 FROM watcher_matches m WHERE m.org_id = ${"orgId"} AND m.board_id = ${"boardId"}
        AND m.event = candidate.id AND m.state = 'pending' LIMIT 1) IS NULL
      AND (SELECT 1 FROM webhook_deliveries d
        JOIN webhooks w ON w.org_id = d.org_id AND w.board_id = d.board_id AND w.id = d.webhook
        WHERE d.org_id = ${"orgId"} AND d.board_id = ${"boardId"} AND d.event = candidate.id LIMIT 1) IS NULL
      AND (candidate.actor IS NULL OR candidate.actor NOT LIKE 'ob:conn:%+%' OR EXISTS (
        SELECT 1 FROM events activity WHERE activity.org_id = ${"orgId"} AND activity.board_id = ${"boardId"}
          AND activity.type <> 'actor.seen' AND activity.actor LIKE 'ob:conn:%+%' AND activity.actor = candidate.actor
          AND (activity.at, activity.id) > (candidate.at, candidate.id) AND activity.at < ${candidateDay} + 86400000))`,
  ),
};

export function compactionView(
  db: Db,
  dialect: Dialect,
): Pick<PlatformView, "compactionBoards" | "compactActorSightings" | "compactTaskRenewals"> {
  async function compact(
    keys: BoardKeys,
    cutoff: number,
    requiresShipping: boolean,
    after: CompactionCursor | undefined,
    window: typeof compactionStatements.compactionWindow,
    remove: typeof compactionStatements.compactActorSightings,
  ) {
    const params = { ...keys, cutoff, afterAt: after?.at ?? Number.MIN_SAFE_INTEGER, afterId: after?.id ?? 0 };
    const [end] = await query(db, dialect, window, { ...params, offset: batchSize - 1 });
    const next = end ? { at: Number(end.at), id: Number(end.id) } : undefined;
    // Bound the supersession and usage lookups even when all events in the window must be kept.
    const rows = await query(db, dialect, remove, {
      ...params,
      endAt: next?.at ?? cutoff,
      endId: next?.id ?? 0,
      requiresShipping: Number(requiresShipping),
      limit: batchSize,
    });
    return { deleted: rows.length, next };
  }

  return {
    async compactionBoards(after, limit) {
      const rows = await query(db, dialect, compactionDiscovery.compactionBoards, { after, limit });
      return rows.map(({ id, org_id }) => ({ boardId: Number(id), orgId: Number(org_id) }));
    },
    compactActorSightings: (keys, cutoff, requiresShipping, after) =>
      compact(
        keys,
        cutoff,
        requiresShipping,
        after,
        compactionStatements.compactionWindow,
        compactionStatements.compactActorSightings,
      ),
    compactTaskRenewals: (keys, cutoff, requiresShipping, after) =>
      compact(
        keys,
        cutoff,
        requiresShipping,
        after,
        compactionStatements.taskRenewalWindow,
        compactionStatements.compactTaskRenewals,
      ),
  };
}
