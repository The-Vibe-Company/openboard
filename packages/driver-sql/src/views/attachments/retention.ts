import { checkAttachmentBytes, storageHeadroom } from "@openboard/core";
import { ATTACHMENT_RETENTION_JOB, BLOB_GC_JOB, type BoardKeys, OBJECT_GC_JOB } from "@openboard/ports";
import type { Db, Dialect, Row } from "../../db.ts";
import { type Fragment, query, sql } from "../../sql.ts";
import { auditStatements } from "../audit.ts";
import type { BoardStorage } from "../boards.ts";
import { type JobWrites, jobWriter } from "../jobs/index.ts";
import { orgDeletionStatements } from "../operator/org-deletion.ts";
import { orgStatements } from "../orgs.ts";

const day = 86_400_000;
const batch = 128;
const kind = ATTACHMENT_RETENTION_JOB;
const pendingIds: Fragment = {
  fragment: ({ name }) =>
    name === "postgres" ? "jsonb_array_elements_text(s.attachments::jsonb)" : "json_each(s.attachments)",
};
const elements: Fragment = {
  fragment: ({ name }) => (name === "postgres" ? "jsonb_array_elements(input.data::jsonb)" : "json_each(input.data)"),
};
const hashes: Fragment = {
  fragment: ({ name }) =>
    name === "postgres" ? "jsonb_array_elements_text(input.data::jsonb)" : "json_each(input.data)",
};

export const retentionStatements = {
  setRetentionDays: sql`UPDATE orgs SET attachment_retention_days = ${"days"} FROM boards b
    WHERE b.org_id = ${"orgId"} AND b.id = ${"boardId"} AND b.org_id = orgs.id`,
  cancelRetention: sql`DELETE FROM jobs WHERE org_id = ${"orgId"} AND kind = ${"kind"}`,
  oldestAttachments: sql`WITH pinned AS MATERIALIZED (
      SELECT s.org_id, s.board_id, f.value AS id FROM schedules s CROSS JOIN ${pendingIds} f
      WHERE s.org_id = ${"orgId"} AND s.state = 'pending' AND s.attachments <> '[]'
    )
    SELECT a.board_id, a.id, a.sha256, a.at, COALESCE(a.stored_size, a.size) AS charge
    FROM attachments a LEFT JOIN pinned p ON p.org_id = a.org_id AND p.board_id = a.board_id AND p.id = a.id
    WHERE a.org_id = ${"orgId"} AND a.attached = 1 AND a.at <= ${"cutoff"}
      AND (a.at, a.board_id, a.id) > (${"at"}, ${"boardId"}, ${"id"})
      AND (${"protect"} = 0 OR a.backup_shipped_at IS NOT NULL) AND p.id IS NULL
    ORDER BY a.at, a.board_id, a.id LIMIT ${"batch"}`,
  removeReferences: sql`DELETE FROM attachments WHERE org_id = ${"orgId"} AND (board_id,id) IN (
    SELECT b.id, item.value ->> 1 FROM (SELECT CAST(${"targets"} AS TEXT) AS data) input
    CROSS JOIN ${elements} item JOIN boards b ON b.id = CAST(item.value ->> 0 AS BIGINT)
    WHERE b.org_id = ${"orgId"}
  ) RETURNING board_id, sha256, COALESCE(stored_size,size) AS charge`,
  remainingReferences: sql`SELECT a.sha256, COUNT(*) AS refs
    FROM (SELECT CAST(${"hashes"} AS TEXT) AS data) input CROSS JOIN ${hashes} h
    JOIN attachments a ON a.sha256 = h.value WHERE a.org_id = ${"orgId"} GROUP BY a.sha256`,
  removeExpiredBlobs: sql`DELETE FROM blobs WHERE org_id = ${"orgId"} AND sha256 IN (
    SELECT h.value FROM (SELECT CAST(${"hashes"} AS TEXT) AS data) input
    CROSS JOIN ${hashes} h JOIN blobs b ON b.sha256 = h.value WHERE b.org_id = ${"orgId"}
  ) RETURNING object_id`,
  refundAttachments: sql`UPDATE orgs SET attachment_bytes = attachment_bytes - ${"bytes"} FROM boards b
    WHERE b.org_id = ${"orgId"} AND b.id = ${"boardId"} AND orgs.id = b.org_id`,
};

const s = retentionStatements;
type Target = [number, string];

export async function setRetention(
  tx: Db,
  dialect: Dialect,
  orgId: number,
  days: number | null,
  at: number,
  committed: JobWrites["committed"],
) {
  const [board] = await query(tx, dialect, orgDeletionStatements.purgeJobBoard, { orgId });
  if (!board) throw new Error("Missing retention job board");
  const keys = { orgId, boardId: Number(board.id) };
  await query(tx, dialect, s.setRetentionDays, { ...keys, days });
  await query(tx, dialect, s.cancelRetention, { orgId, kind });
  if (days !== null) await jobWriter(tx, dialect, keys, committed).enqueue(kind, at, { retention: true });
}

/** Both the live path and hosted replay own the org lock. Refund the actual last copy at its current encoding. */
export async function removeRetained(tx: Db, dialect: Dialect, orgId: number, targets: Target[], at: number) {
  const rows = await query(tx, dialect, s.removeReferences, { orgId, targets: JSON.stringify(targets) });
  const first = rows[0];
  if (!first) return 0;
  const charges = new Map(rows.map((r) => [String(r.sha256), Number(r.charge)]));
  const pending = await query(tx, dialect, s.remainingReferences, {
    orgId,
    hashes: JSON.stringify([...charges.keys()]),
  });
  for (const row of pending) charges.delete(String(row.sha256));
  if (!charges.size) return 0;
  const keys = { orgId, boardId: Number(first.board_id) };
  const queue = jobWriter(tx, dialect, keys, () => {});
  if (dialect.name === "sqlite") {
    for (const sha256 of charges.keys()) await queue.enqueue(BLOB_GC_JOB, at, { sha256 });
  } else {
    const deleted = await query(tx, dialect, s.removeExpiredBlobs, {
      orgId,
      hashes: JSON.stringify([...charges.keys()]),
    });
    for (const { object_id } of deleted) {
      if (typeof object_id === "string") await queue.enqueue(OBJECT_GC_JOB, at, { object: object_id });
    }
  }
  const bytes = [...charges.values()].reduce((total, charge) => total + charge, 0);
  await query(tx, dialect, s.refundAttachments, { ...keys, bytes });
  return bytes;
}

async function expire(tx: Db, dialect: Dialect, orgId: number, targets: Target[], at: number, cause: "age" | "quota") {
  const bytes = await removeRetained(tx, dialect, orgId, targets, at);
  const [head] = await query(tx, dialect, auditStatements.orgAuditHead, { orgId });
  await query(tx, dialect, orgStatements.insertOrgEvent, {
    orgId,
    id: Number(head?.head ?? 0) + 1,
    at,
    actor: "ob:system:retention",
    type: "ob.attachments.expired",
    payload: JSON.stringify({ cause, bytes, count: targets.length, targets }),
  });
  return bytes;
}

function oldest(tx: Db, dialect: Dialect, orgId: number, protect: boolean, cutoff: number, cursor?: Row) {
  return query(tx, dialect, s.oldestAttachments, {
    orgId,
    cutoff,
    batch,
    protect: Number(protect),
    at: Number(cursor?.at ?? -1),
    boardId: Number(cursor?.board_id ?? 0),
    id: String(cursor?.id ?? ""),
  });
}
const target = (row: Row): Target => [Number(row.board_id), String(row.id)];

export async function sweepRetention(
  tx: Db,
  dialect: Dialect,
  keys: BoardKeys,
  org: Row | undefined,
  at: number,
  protect: boolean,
) {
  if (!org?.attachment_retention_days || org.purged_at != null) return false;
  const cutoff = at - Number(org.attachment_retention_days) * day;
  const rows =
    org.deleted_at == null ? await oldest(tx, dialect, keys.orgId, protect || org.blob_storage === "s3", cutoff) : [];
  if (rows.length) await expire(tx, dialect, keys.orgId, rows.map(target), at, "age");
  const next = rows.length === batch ? at : at + 60_000;
  await jobWriter(tx, dialect, keys, () => {}).enqueue(kind, next, { retention: true });
  return rows.length > 0;
}

export async function admitAttachment(
  tx: Db,
  dialect: Dialect,
  org: Row | undefined,
  storage: BoardStorage,
  charge: number,
  at: number,
  protect: boolean,
) {
  const used = storage.boardBytes + storage.otherBytes;
  const needed = charge - (storageHeadroom(0, storage.limit).uploadBytesRemaining - used);
  const freed =
    charge && org?.attachment_retention_days && needed > 0 && needed <= Number(org.attachment_bytes)
      ? await makeRoom(tx, dialect, Number(org.id), at, protect || org.blob_storage === "s3", needed)
      : 0;
  checkAttachmentBytes(used - freed, charge, storage.limit);
}

/** Wait for the most recent copy of a shared file before reclaiming its bytes. */
async function makeRoom(tx: Db, dialect: Dialect, orgId: number, at: number, protect: boolean, needed: number) {
  const seen = new Map<string, { refs: number; targets: Target[] }>();
  const victims: Target[] = [];
  let cursor: Row = {};
  let selected = 0;
  while (selected < needed) {
    const rows = await oldest(tx, dialect, orgId, protect, at, cursor);
    // Count each hash once even if thousands of duplicates span many pages.
    const hashes = new Set(rows.map((r) => String(r.sha256)).filter((hash) => !seen.has(hash)));
    if (hashes.size) {
      const counts = await query(tx, dialect, s.remainingReferences, { orgId, hashes: JSON.stringify([...hashes]) });
      for (const row of counts) seen.set(String(row.sha256), { refs: Number(row.refs), targets: [] });
    }
    for (const row of rows) {
      const hash = String(row.sha256);
      const group = seen.get(hash);
      if (!group) throw new Error("Missing attachment references under lock");
      group.targets.push(target(row));
      if (group.targets.length === group.refs) {
        for (const pair of group.targets) victims.push(pair);
        seen.delete(hash);
        selected += Number(row.charge);
        if (selected >= needed) break;
      }
    }
    if (rows.length < batch) break;
    cursor = rows[rows.length - 1]!;
  }
  if (selected < needed) return 0;
  let freed = 0;
  for (let i = 0; i < victims.length; i += batch)
    freed += await expire(tx, dialect, orgId, victims.slice(i, i + batch), at, "quota");
  return freed;
}
