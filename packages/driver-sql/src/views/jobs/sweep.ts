import type { PlatformView } from "@openboard/ports";
import type { Db, Dialect } from "../../db.ts";
import { type Fragment, query, sql } from "../../sql.ts";
import { activeBoardKinds } from "./writer.ts";

const day = 86_400_000;
const batchSize = 1000;
const extraBatches = 10;
const clockSkewMs = 60_000;
const batchLimit: Fragment = { fragment: () => String(batchSize) };
const skipLocked: Fragment = {
  fragment: ({ name }) => (name === "postgres" ? " FOR UPDATE OF candidate SKIP LOCKED" : ""),
};

// Each call uses static schema identifiers and a matching retention index. Lock the picked rows
// before deleting so a concurrent retry or sweep cannot change the batch underneath us.
function expiredBatch(table: string, key: string, time: string, state = "1 = 1", inclusive = false) {
  const pendingUsage: Fragment = {
    fragment: () =>
      table === "webhook_deliveries"
        ? "pending_usage AS MATERIALIZED (SELECT org_id, job_key FROM usage_pending_days WHERE job_key IS NOT NULL),"
        : "",
  };
  const target: Fragment = { fragment: () => table };
  const keys: Fragment = { fragment: () => key };
  const timeColumn: Fragment = { fragment: () => time };
  const eligible: Fragment = { fragment: () => state };
  const comparison: Fragment = { fragment: () => (inclusive ? "<=" : "<") };
  const composite = key.includes(",");
  const match: Fragment = { fragment: () => (composite ? `(${key})` : key) };
  return sql`WITH ${pendingUsage} picked AS MATERIALIZED (
    SELECT ${keys} FROM ${target} AS candidate WHERE ${eligible} AND ${timeColumn} ${comparison} ${"cutoff"}
    ORDER BY ${timeColumn} LIMIT ${batchLimit}${skipLocked}
  )
  DELETE FROM ${target} WHERE ${match} IN (SELECT ${keys} FROM picked) RETURNING 1`;
}

// An outage can outlast delivery retention. Preserve source rows until their day is recorded.
const deliveryNotPending = `(candidate.org_id,
  CAST(candidate.created_at - (candidate.created_at % 86400000 + 86400000) % 86400000 AS TEXT))
  NOT IN (SELECT org_id, job_key FROM pending_usage)`;

export const sweepStatements = {
  sweepTombstonedJobs: sql`WITH picked AS MATERIALIZED (
    SELECT candidate.id FROM boards b JOIN jobs candidate ON candidate.board_id = b.id AND candidate.org_id = b.org_id
    WHERE b.deleted_at IS NOT NULL AND candidate.kind IN ${activeBoardKinds}
    ORDER BY candidate.id LIMIT ${batchLimit}${skipLocked}
  )
  DELETE FROM jobs WHERE id IN (SELECT id FROM picked) RETURNING 1`,
  sweepRates: expiredBatch("rate_counters", "key, window_start", "expires_at", undefined, true),
  sweepFinishedDeliveries: expiredBatch(
    "webhook_deliveries",
    "id",
    "done_at",
    `state IN ('done', 'skipped') AND ${deliveryNotPending}`,
  ),
  sweepDeadDeliveries: expiredBatch("webhook_deliveries", "id", "done_at", `state = 'dead' AND ${deliveryNotPending}`),
  sweepInboundSeen: expiredBatch("inbound_seen", "endpoint, event_id", "at"),
  sweepWatcherMatches: expiredBatch("watcher_matches", "board_id, id", "next_at", "state = 'done'"),
  sweepSessions: expiredBatch("sessions", "id_hash", "expires_at", undefined, true),
  sweepDeviceCodes: expiredBatch("device_codes", "device_hash", "expires_at", undefined, true),
  sweepAcceptedInvitations: expiredBatch("invitations", "id", "accepted_at", "accepted_at IS NOT NULL"),
  sweepExpiredInvitations: expiredBatch("invitations", "id", "expires_at", "accepted_at IS NULL"),
};

const retention = {
  sweepFinishedDeliveries: 7 * day,
  sweepDeadDeliveries: 30 * day,
  sweepInboundSeen: 7 * day,
  sweepWatcherMatches: day,
  sweepSessions: 0,
  sweepDeviceCodes: 0,
  sweepAcceptedInvitations: 90 * day,
  sweepExpiredInvitations: 90 * day,
} satisfies Partial<Record<keyof typeof sweepStatements, number>>;

export function sweepView(db: Db, dialect: Dialect): Pick<PlatformView, "sweepExpired"> {
  return {
    async sweepExpired(now, scope) {
      await query(db, dialect, sweepStatements.sweepRates, { cutoff: now - clockSkewMs });
      await query(db, dialect, sweepStatements.sweepTombstonedJobs, {});
      if (scope === "rates-and-jobs") return;
      type Kind = keyof typeof retention;
      const pending: Kind[] = [];
      const sweep = async (kind: Kind) => {
        const rows = await query(db, dialect, sweepStatements[kind], { cutoff: now - retention[kind] });
        if (rows.length === batchSize) pending.push(kind);
      };
      for (const kind of Object.keys(retention) as Kind[]) await sweep(kind);
      // Give every table a first batch, then drain heavy backlogs fairly within the wake budget.
      for (let batch = 0; batch < extraBatches; batch++) {
        const kind = pending.shift();
        if (!kind) break;
        await sweep(kind);
      }
    },
  };
}
