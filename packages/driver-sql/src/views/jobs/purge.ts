import { ORG_PURGE_RETENTION_MS } from "@openboard/core";
import { type BoardKeys, type JobPayload, type OrgScope, type OrgView, PURGE_ORG_JOB } from "@openboard/ports";
import type { Db, Dialect } from "../../db.ts";
import { type Fragment, forUpdate, query, type Statement, sql } from "../../sql.ts";
import { type JobWrites, jobWriter, readLeasedJob } from "./index.ts";

const batchSize = 1000;
type BatchParam = "orgId" | "boardId" | "batchSize";

// Both query levels bind the tenant. Lock before counting the batch so a concurrent
// retention sweep cannot remove a picked row and make a full batch look short.
function deleteBatch(table: string, key: string, scope: "org" | "board" | "both") {
  const fragment = (value: string): Fragment => ({ fragment: () => value });
  const from = fragment(table);
  const keys = fragment(key);
  const tenantColumns = scope === "both" ? ["org_id", "board_id"] : [scope === "org" ? "org_id" : "board_id"];
  const picked = fragment([...new Set([...key.split(", "), ...tenantColumns])].join(", "));
  if (scope === "both") {
    return sql<BatchParam>`WITH picked AS MATERIALIZED (
      SELECT ${picked} FROM ${from} WHERE org_id = ${"orgId"} AND board_id = ${"boardId"}
      ORDER BY ${keys} LIMIT ${"batchSize"}${forUpdate}
    ) DELETE FROM ${from} WHERE org_id = ${"orgId"} AND board_id = ${"boardId"}
      AND (${keys}) IN (SELECT ${keys} FROM picked WHERE org_id = ${"orgId"} AND board_id = ${"boardId"})
      RETURNING 1`;
  }
  const column = fragment(scope === "org" ? "org_id" : "board_id");
  const tenant = scope === "org" ? "orgId" : "boardId";
  return sql<BatchParam>`WITH picked AS MATERIALIZED (
    SELECT ${picked} FROM ${from} WHERE ${column} = ${tenant}
    ORDER BY ${keys} LIMIT ${"batchSize"}${forUpdate}
  ) DELETE FROM ${from} WHERE ${column} = ${tenant}
    AND (${keys}) IN (SELECT ${keys} FROM picked WHERE ${column} = ${tenant}) RETURNING 1`;
}

function deletes(tables: Readonly<Record<string, string>>, scope: "org" | "both") {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(tables).map(([table, key]) => [`purge_${table}`, deleteBatch(table, key, scope)]),
    ),
  );
}

const orgDeletes = deletes(
  {
    blobs: "org_id, sha256",
    device_codes: "device_hash",
    invitations: "id",
    memberships: "org_id, user_id",
    org_events: "org_id, id",
    org_export_audit: "org_id, id",
    org_exports: "org_id, id",
    personal_tokens: "id",
    shipping: "org_id, board_id",
    tenant_rate_counters: "key, window_start",
    usage_daily: "day",
  },
  "org",
);

const boardDeletes = {
  ...deletes(
    {
      attachments: "board_id, id",
      terms: "board_id, message, term, value",
      actors: "board_id, id",
      channels: "board_id, path",
      connection_agents: "id",
      connections: "id",
      events: "board_id, id",
      grants: "board_id, id",
      messages: "board_id, id",
      schemas: "board_id, id",
      schedules: "board_id, id",
      tasks: "board_id, id",
      task_batches: "board_id, principal, id",
      watcher_matches: "board_id, id",
      webhook_deliveries: "id",
      webhook_secrets: "id",
      webhooks: "id",
      inbound_seen: "endpoint, event_id",
      inbound_secrets: "id",
      inbound_endpoints: "id",
      watcher_registrations: "board_id, owner",
    },
    "both",
  ),
  purge_grant_principals: deleteBatch("grant_principals", "board_id, grant_id, kind, key", "board"),
  purge_task_needs: deleteBatch("task_needs", "board_id, task, needs", "board"),
};

const lockOrg: Fragment = { fragment: ({ name }) => (name === "postgres" ? " FOR UPDATE OF o" : "") };

export const purgeStatements = {
  ...orgDeletes,
  ...boardDeletes,
  purge_lock_org: sql`SELECT o.deleted_at FROM orgs o JOIN boards b ON b.org_id = o.id
    WHERE b.org_id = ${"orgId"} AND b.id = ${"boardId"}${lockOrg}`,
  purge_lock_board: sql`SELECT id FROM boards WHERE org_id = ${"orgId"} AND id = ${"boardId"}${forUpdate}`,
  purge_next_board: sql`SELECT id FROM boards WHERE org_id = ${"orgId"} AND id <> ${"boardId"}
    ORDER BY id LIMIT 1${forUpdate}`,
  // Cancel rollups before deleting deliveries, so the usage retention trigger lets them go.
  purge_jobs: sql`WITH picked AS MATERIALIZED (
    SELECT org_id, id FROM jobs WHERE org_id = ${"orgId"} AND id <> ${"id"} ORDER BY id LIMIT ${"batchSize"}${forUpdate}
  ) DELETE FROM jobs WHERE org_id = ${"orgId"} AND id IN (SELECT id FROM picked WHERE org_id = ${"orgId"}) RETURNING 1`,
  purge_check_exports: sql`SELECT 1 FROM org_exports WHERE org_id = ${"orgId"} LIMIT 1`,
  purge_check_shipping: sql`SELECT 1 FROM shipping WHERE org_id = ${"orgId"} LIMIT 1`,
  purge_boards: sql`DELETE FROM boards WHERE org_id = ${"orgId"} AND id = ${"boardId"}`,
  markPurgeStarted: sql`UPDATE jobs SET payload = ${"payload"}
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND id = ${"id"}`,
  markPurgeComplete: sql`UPDATE orgs SET purged_at = ${"now"}, attachment_bytes = NULL FROM boards b
    WHERE b.org_id = ${"orgId"} AND b.id = ${"boardId"} AND orgs.id = b.org_id`,
};

async function removeBatches(
  tx: Db,
  dialect: Dialect,
  statements: readonly Statement<BatchParam>[],
  keys: BoardKeys,
  remaining: number,
) {
  for (const statement of statements) {
    const rows = await query(tx, dialect, statement, { ...keys, batchSize: remaining });
    remaining -= rows.length;
    if (remaining === 0) break;
  }
  return remaining;
}

async function purgeBatch(tx: Db, dialect: Dialect, keys: BoardKeys, id: string) {
  // Backfill can still lock tombstoned boards before touching jobs, including on older replicas.
  // Lock this batch's boards first. The anchor stays locked through the continuation insert.
  await query(tx, dialect, purgeStatements.purge_lock_board, keys);
  const [next] = await query(tx, dialect, purgeStatements.purge_next_board, keys);
  const jobs = await query(tx, dialect, purgeStatements.purge_jobs, { ...keys, id, batchSize });
  const remaining = batchSize - jobs.length;
  if (remaining === 0) return false;
  const board = next ? { ...keys, boardId: Number(next.id) } : keys;
  const left = await removeBatches(tx, dialect, Object.values(boardDeletes), board, remaining);
  if (left === 0) return false;
  if (next) {
    await query(tx, dialect, purgeStatements.purge_boards, board);
    return false;
  }
  // Keep the routing board until the job and all remaining organization rows are gone.
  return (await removeBatches(tx, dialect, Object.values(orgDeletes), keys, left)) > 0;
}

async function checkBackups(tx: Db, dialect: Dialect, keys: BoardKeys) {
  const shipped = await query(tx, dialect, purgeStatements.purge_check_shipping, keys);
  const exports = await query(tx, dialect, purgeStatements.purge_check_exports, keys);
  if (shipped.length || exports.length) throw new Error("Backup bucket required to purge backups");
}

export function purgeOrgView(
  db: Db,
  dialect: Dialect,
  { orgId }: OrgScope,
  jobs: JobWrites,
  purgeBlobs?: (orgId: number) => Promise<void>,
): Pick<OrgView, "purgeOrg"> {
  return {
    async purgeOrg(boardId, id, lease, now, deleteBackup) {
      const keys = { orgId, boardId };
      const deletesExternal = !!(deleteBackup || purgeBlobs);
      async function eligible(tx: Db, at: number): Promise<JobPayload | null> {
        const [org] = await query(tx, dialect, purgeStatements.purge_lock_org, keys);
        if (org?.deleted_at == null || Number(org.deleted_at) + ORG_PURGE_RETENTION_MS > at) return null;
        const payload = await readLeasedJob(tx, dialect, keys, id, lease, at);
        return payload?.deletedAt === Number(org.deleted_at) ? payload : null;
      }

      if (deletesExternal) {
        const payload = await db.transaction(async (tx) => {
          const payload = await eligible(tx, Math.max(now, jobs.now()));
          if (!payload || payload.storageCleared) return payload;
          if (!deleteBackup) await checkBackups(tx, dialect, keys);
          // Persist the restore fence before touching external storage.
          await query(tx, dialect, purgeStatements.markPurgeStarted, {
            ...keys,
            id,
            payload: JSON.stringify({ ...payload, purgeStarted: true }),
          });
          return payload;
        });
        if (!payload) return false;
        if (!payload.storageCleared) {
          await deleteBackup?.();
          await purgeBlobs?.(orgId);
        }
      }

      const next = await db.transaction(async (tx) => {
        const at = Math.max(now, jobs.now());
        const payload = await eligible(tx, at);
        if (!payload) return;
        if (!deleteBackup && !payload.storageCleared) await checkBackups(tx, dialect, keys);
        const complete = await purgeBatch(tx, dialect, keys, id);
        const writer = jobWriter(tx, dialect, keys, () => {});
        // The job was fenced under its row lock before making changes to this batch.
        await writer.takeJob(id, lease, at);
        if (!complete) {
          await writer.enqueue(PURGE_ORG_JOB, at, { ...payload, purgeStarted: true, storageCleared: true });
          return { dueAt: at };
        }
        await query(tx, dialect, purgeStatements.markPurgeComplete, { ...keys, now: at });
        await query(tx, dialect, purgeStatements.purge_boards, keys);
        return { dueAt: null };
      });
      if (next?.dueAt != null) jobs.committed(PURGE_ORG_JOB, next.dueAt);
      return next?.dueAt === null;
    },
  };
}
