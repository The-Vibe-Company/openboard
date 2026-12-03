import {
  type BoardJobWriter,
  type BoardKeys,
  JOB_LEASE_MS,
  type JobLease,
  type JobPayload,
  SCHEDULE_SEND_JOB,
  TASK_EXPIRY_JOB,
  WEBHOOK_DELIVERY_JOB,
  WEBHOOK_RESEND_JOB,
} from "@openboard/ports";
import type { Db, Dialect } from "../../db.ts";
import { type Fragment, forUpdate, query, sql } from "../../sql.ts";
import type { JobWrites } from "./index.ts";

// Usage, backup, blob GC and organization maintenance may still need a tombstoned board.
export const activeBoardKinds: Fragment = {
  fragment: () => `('${TASK_EXPIRY_JOB}', '${SCHEDULE_SEND_JOB}', '${WEBHOOK_DELIVERY_JOB}', '${WEBHOOK_RESEND_JOB}')`,
};

export const jobStatements = {
  enqueueJob: sql`INSERT INTO jobs (org_id, board_id, kind, available_at, payload)
    VALUES (${"orgId"}, ${"boardId"}, ${"kind"}, ${"dueAt"}, ${"payload"})`,
  // Keep the lease fenced through any state change made before takeJob in the same transaction.
  readLeasedJob: sql`SELECT payload FROM jobs WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND id = ${"id"}
    AND instance_id = ${"instanceId"} AND available_at = ${"until"} AND available_at > ${"now"}${forUpdate}`,
  extendJob: sql`UPDATE jobs SET available_at = ${"extendedUntil"}
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND id = ${"id"}
    AND instance_id = ${"instanceId"} AND available_at = ${"until"} AND available_at > ${"now"} RETURNING payload`,
  takeJob: sql`DELETE FROM jobs WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND id = ${"id"}
    AND instance_id = ${"instanceId"} AND available_at = ${"until"} AND available_at > ${"now"} RETURNING payload`,
  rescheduleJob: sql`UPDATE jobs SET available_at = ${"dueAt"}, instance_id = NULL, payload = ${"payload"}
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND id = ${"id"}
    AND instance_id = ${"instanceId"} AND available_at = ${"until"} AND available_at > ${"now"} RETURNING kind`,
};

export async function readLeasedJob(
  tx: Db,
  dialect: Dialect,
  keys: BoardKeys,
  id: string,
  lease: JobLease,
  now: number,
): Promise<JobPayload | null> {
  const [row] = await query(tx, dialect, jobStatements.readLeasedJob, {
    ...keys,
    id,
    instanceId: lease.instanceId,
    until: lease.claimedAt + JOB_LEASE_MS,
    now,
  });
  return row ? (JSON.parse(String(row.payload)) as JobPayload) : null;
}

export async function extendLeasedJob(
  tx: Db,
  dialect: Dialect,
  keys: BoardKeys,
  id: string,
  lease: JobLease,
  now: number,
  extendedUntil: number,
): Promise<{ payload: JobPayload; lease: JobLease } | null> {
  const { instanceId, claimedAt } = lease;
  const [row] = await query(tx, dialect, jobStatements.extendJob, {
    ...keys,
    id,
    instanceId,
    until: claimedAt + JOB_LEASE_MS,
    now,
    extendedUntil,
  });
  return row
    ? { payload: JSON.parse(String(row.payload)), lease: { instanceId, claimedAt: extendedUntil - JOB_LEASE_MS } }
    : null;
}

export function jobWriter(tx: Db, dialect: Dialect, keys: BoardKeys, enqueued: JobWrites["committed"]): BoardJobWriter {
  const leaseParams = (id: string, { instanceId, claimedAt }: JobLease, now: number) => ({
    ...keys,
    id,
    instanceId,
    until: claimedAt + JOB_LEASE_MS,
    now,
  });
  return {
    async enqueue(kind, dueAt, payload) {
      await query(tx, dialect, jobStatements.enqueueJob, { ...keys, kind, dueAt, payload: JSON.stringify(payload) });
      enqueued(kind, dueAt);
    },
    readJob: (id, lease, now) => readLeasedJob(tx, dialect, keys, id, lease, now),
    async rescheduleJob(id, lease, now, dueAt, payload) {
      const [row] = await query(tx, dialect, jobStatements.rescheduleJob, {
        ...leaseParams(id, lease, now),
        dueAt,
        payload: JSON.stringify(payload),
      });
      if (row) enqueued(String(row.kind), dueAt);
      return row !== undefined;
    },
    async takeJob(id, lease, now) {
      const [row] = await query(tx, dialect, jobStatements.takeJob, leaseParams(id, lease, now));
      return row ? JSON.parse(String(row.payload)) : null;
    },
  };
}
