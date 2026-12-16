import { type Attachment, BoardError } from "@openboard/contract";
import { dailyEventWindow } from "@openboard/core";
import {
  type AttachmentReads,
  type AttachmentRecord,
  BLOB_GC_JOB,
  type BlobKey,
  type Blobs,
  type BoardKeys,
  type BoardView,
  OBJECT_GC_JOB,
} from "@openboard/ports";
import type { Db, Dialect } from "../../db.ts";
import { type Fragment, query, sql } from "../../sql.ts";
import { lockBoard } from "../boards.ts";
import { type JobWrites, jobWriter } from "../jobs/index.ts";
import { compressBlob, compressionThreshold } from "./codec.ts";
import { commitObject, objectStatements } from "./objects.ts";
import { admitAttachment, sweepRetention } from "./retention.ts";

const backfillBatchSize = 100;
const backupRetryMs = 60_000;
export const attachmentLifetime = 24 * 60 * 60 * 1_000;
const boardLock: Fragment = { fragment: ({ lockSuffix }) => lockSuffix };

const orgLock: Fragment = { fragment: ({ name }) => (name === "postgres" ? " FOR UPDATE OF o" : "") };
export const attachmentIds: Fragment = {
  fragment: ({ name }) =>
    name === "postgres" ? "jsonb_array_elements_text(input.data::jsonb)" : "json_each(input.data)",
};

export const attachmentStatements = {
  attachmentsForPost: sql`SELECT DISTINCT a.id, a.name, a.type, a.size, a.uploader, a.sha256, m.channel
    FROM (SELECT CAST(${"ids"} AS TEXT) AS data) input JOIN ${attachmentIds} wanted ON TRUE
    JOIN attachments a ON a.id = wanted.value
    LEFT JOIN (terms t JOIN messages m ON m.org_id = t.org_id AND m.board_id = t.board_id
      AND m.id = t.message AND m.deleted = 0)
      ON t.org_id = a.org_id AND t.board_id = a.board_id AND t.term = '^' AND t.value = a.id
    WHERE a.org_id = ${"orgId"} AND a.board_id = ${"boardId"}`,
  attachmentLockOrg: sql`SELECT o.id, o.blob_compression, o.deleted_at, o.purged_at, o.attachment_bytes,
    o.attachment_retention_days, o.blob_storage FROM boards b JOIN orgs o ON o.id = b.org_id
    WHERE b.org_id = ${"orgId"} AND b.id = ${"boardId"}${orgLock}`,
  lockAttachmentBoard: sql`SELECT id FROM boards WHERE org_id = ${"orgId"} AND id = ${"boardId"}${boardLock}`,
  markLegacyAttachments: sql`UPDATE attachments SET gc_enqueued = 1
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND id IN (
      SELECT id FROM attachments WHERE org_id = ${"orgId"} AND board_id = ${"boardId"}
        AND attached = 0 AND gc_enqueued IS NULL ORDER BY id LIMIT ${"limit"}
    ) RETURNING id, at`,
  pendingOrphanBackup: sql`SELECT 1 FROM attachments WHERE org_id = ${"orgId"} AND board_id = ${"boardId"}
    AND id = ${"id"} AND attached = 0 AND channel_orphaned = 1 AND backup_shipped_at IS NULL`,
  deleteUnattached: sql`DELETE FROM attachments WHERE org_id = ${"orgId"} AND board_id = ${"boardId"}
    AND id = ${"id"} AND attached = 0 AND at <= ${"cutoff"} RETURNING sha256, COALESCE(stored_size, size) AS charge`,
  attachmentAlreadyStored: sql`SELECT size, stored_size FROM attachments WHERE org_id = ${"orgId"} AND sha256 = ${"sha256"} LIMIT 1`,
  adjustStoredAttachmentBytes: sql`UPDATE orgs SET attachment_bytes = COALESCE(attachment_bytes, 0) + ${"size"}
    FROM boards b WHERE b.org_id = ${"orgId"} AND b.id = ${"boardId"} AND orgs.id = b.org_id`,
  insertAttachment: sql`INSERT INTO attachments (org_id, board_id, id, blob_key, sha256, name, type, size, stored_size, uploader, at, gc_enqueued)
    VALUES (${"orgId"}, ${"boardId"}, ${"id"}, ${"key"}, ${"sha256"}, ${"name"}, ${"type"}, ${"size"}, ${"storedSize"}, ${"uploader"}, ${"at"}, 1)`,
  markAttachment: sql`UPDATE attachments SET attached = 1 WHERE org_id = ${"orgId"} AND board_id = ${"boardId"}
    AND id = ${"id"} AND attached = 0`,
  insertAttachmentTerm: sql`INSERT INTO terms (org_id, board_id, message, term, value)
    VALUES (${"orgId"}, ${"boardId"}, ${"message"}, '^', ${"id"}) ON CONFLICT (board_id, message, term, value) DO NOTHING`,
  insertBlob: sql`INSERT INTO blobs (org_id, sha256, size, data, encoding, at, object_id)
    VALUES (${"orgId"}, ${"sha256"}, ${"size"}, ${"data"}, ${"encoding"}, ${"at"}, ${"object"})
    ON CONFLICT (org_id, sha256) DO NOTHING RETURNING sha256`,
  deleteBlob: sql`DELETE FROM blobs WHERE org_id = ${"orgId"} AND sha256 = ${"sha256"} RETURNING object_id`,
  getBlob: sql`SELECT data, encoding, size, at, object_id, from_backup FROM blobs WHERE org_id = ${"orgId"} AND sha256 = ${"sha256"}`,
};

export function attachmentReads(db: Db, dialect: Dialect, keys: BoardKeys): AttachmentReads {
  return {
    async attachments(ids) {
      const rows = await query(db, dialect, attachmentStatements.attachmentsForPost, {
        ...keys,
        ids: JSON.stringify(ids),
      });
      const found = new Map<string, AttachmentRecord & { channels: string[] }>();
      for (const row of rows) {
        const id = String(row.id);
        let item = found.get(id);
        if (!item) {
          const attachment: Attachment = { id, name: String(row.name), type: String(row.type), size: Number(row.size) };
          item = {
            attachment,
            key: { orgId: keys.orgId, sha256: String(row.sha256) },
            uploader: String(row.uploader),
            channels: [],
          };
          found.set(id, item);
        }
        if (typeof row.channel === "string") item.channels.push(row.channel);
      }
      return [...found.values()];
    },
  };
}

export async function blobReference(db: Db, dialect: Dialect, key: BlobKey) {
  const [reference] = await query(db, dialect, attachmentStatements.attachmentAlreadyStored, { ...key });
  return reference;
}

/** Skip disabled tenants and duplicates. Only the locked rows can authorize a write. */
async function prepareUpload(db: Db, dialect: Dialect, key: BoardKeys & BlobKey, bytes: Uint8Array, blobs: Blobs) {
  if (dialect.name === "sqlite") return { packed: await compressBlob(bytes) };
  if (bytes.length < compressionThreshold && !blobs.objects) return;
  const [settings] = await query(db, dialect, objectStatements.newBlobSettings, key);
  if (!settings) return;
  const packed = settings.blob_compression === "zstd" ? await compressBlob(bytes) : undefined;
  if (settings.blob_storage !== "s3") return settings.blob_compression === "zstd" ? { packed } : undefined;
  if (!blobs.objects) throw new BoardError("unavailable", "Attachment storage is not configured");
  return { packed, staged: await blobs.objects.stage(key, packed ?? bytes, bytes.length, !!packed) };
}

export function attachmentWrites(
  db: Db,
  dialect: Dialect,
  keys: BoardKeys,
  blobs: (tx: Db) => Blobs,
  jobs: JobWrites,
): Pick<BoardView, "uploadAttachment" | "collectAttachment" | "collectObject"> {
  return {
    ...collectors(db, dialect, keys, blobs, jobs),
    async uploadAttachment(attachment, sha256, uploader, bytes, at, protectUnshipped = true) {
      const dueAt = at + attachmentLifetime;
      const key = { ...keys, sha256 };
      const prepared = await prepareUpload(db, dialect, key, bytes, blobs(db));
      await db.transaction(async (tx) => {
        // Serialize organization-wide byte charges, including across boards, with message writes.
        const [org] = await query(tx, dialect, attachmentStatements.attachmentLockOrg, keys);
        const { storage } = await lockBoard(tx, dialect, keys, null, dailyEventWindow(at), null);
        const existing = await blobReference(tx, dialect, key);
        if (!existing && org?.blob_storage === "s3") {
          if (!prepared?.staged) throw new BoardError("unavailable", "Attachment storage changed during upload");
          await commitObject(tx, keys, prepared.staged, jobs.now());
        }
        const enabled =
          (dialect.name === "sqlite" || org?.blob_compression === "zstd") && bytes.length >= compressionThreshold;
        // Activation or collection can race the preflight. Prepare under lock only in that case.
        const packed = enabled && !existing ? (prepared ? prepared.packed : await compressBlob(bytes)) : undefined;
        const charge = packed?.length ?? attachment.size;
        const storedSize = existing ? (existing.stored_size ?? null) : enabled ? charge : null;
        await admitAttachment(tx, dialect, org, storage, existing ? 0 : charge, at, protectUnshipped);
        // A waiting message write follows the updated locked org row even if its board head did not move.
        if (!existing)
          await query(tx, dialect, attachmentStatements.adjustStoredAttachmentBytes, {
            ...keys,
            size: charge,
          });
        await query(tx, dialect, attachmentStatements.insertAttachment, {
          ...keys,
          ...attachment,
          storedSize,
          sha256,
          uploader,
          at,
          key: `org/${keys.orgId}/sha256/${sha256}`,
        });
        await jobWriter(tx, dialect, keys, () => {}).enqueue(BLOB_GC_JOB, dueAt, { id: attachment.id });
        if (!existing) await blobs(tx).put(key, bytes, at, packed, prepared?.staged?.object);
        else if (dialect.name === "sqlite") {
          // A standalone snapshot may contain only the metadata. Re-upload restores missing bytes.
          const compressed = Number(storedSize ?? attachment.size) < attachment.size;
          await blobs(tx).put(key, bytes, at, compressed ? prepared?.packed : undefined);
        }
      });
      jobs.committed(BLOB_GC_JOB, dueAt);
    },
  };
}

function collectors(
  db: Db,
  dialect: Dialect,
  keys: BoardKeys,
  blobs: (tx: Db) => Blobs,
  jobs: JobWrites,
): Pick<BoardView, "collectAttachment" | "collectObject"> {
  return {
    async collectObject(jobId, lease) {
      const queue = jobWriter(db, dialect, keys, () => {});
      const now = () => Math.max(jobs.now(), lease.claimedAt);
      const payload = await queue.readJob(jobId, lease, now());
      if (!payload) return false;
      const objects = blobs(db).objects;
      if (!objects || typeof payload.object !== "string") throw new Error("Cannot collect attachment object");
      // No database lock spans S3 I/O. A retry can only delete this exact retired generation.
      await objects.remove(keys.orgId, payload.object);
      return !!(await queue.takeJob(jobId, lease, now()));
    },
    collectAttachment(jobId, lease, protectUnshipped) {
      return db.transaction(async (tx) => {
        // Match the upload lock order so another board cannot acquire a reference during collection.
        const [org] = await query(tx, dialect, attachmentStatements.attachmentLockOrg, keys);
        await query(tx, dialect, attachmentStatements.lockAttachmentBoard, keys);
        const now = Math.max(jobs.now(), lease.claimedAt);
        const queue = jobWriter(tx, dialect, keys, () => {});
        const payload = await queue.takeJob(jobId, lease, now);
        if (!payload) return false;
        if (payload.retention === true) return sweepRetention(tx, dialect, keys, org, now, protectUnshipped ?? true);
        if (payload.backfill === true) return backfillAttachments(tx, dialect, keys, queue, now);
        if (dialect.name === "sqlite" && typeof payload.sha256 === "string") {
          const key = { orgId: keys.orgId, sha256: payload.sha256 };
          if (await blobReference(tx, dialect, key)) return false;
          await blobs(tx).delete(key);
          return true;
        }
        if (typeof payload.id !== "string") throw new Error("invalid blob GC job");
        if (
          protectUnshipped &&
          (await query(tx, dialect, attachmentStatements.pendingOrphanBackup, { ...keys, id: payload.id })).length
        ) {
          await queue.enqueue(BLOB_GC_JOB, now + backupRetryMs, payload);
          return false;
        }
        return expireAttachment(tx, dialect, keys, blobs, queue, payload.id, now);
      });
    },
  };
}

async function backfillAttachments(
  tx: Db,
  dialect: Dialect,
  keys: BoardKeys,
  queue: ReturnType<typeof jobWriter>,
  now: number,
) {
  const uploads = await query(tx, dialect, attachmentStatements.markLegacyAttachments, {
    ...keys,
    limit: backfillBatchSize,
  });
  for (const upload of uploads) {
    await queue.enqueue(BLOB_GC_JOB, Number(upload.at) + attachmentLifetime, { id: String(upload.id) });
  }
  if (uploads.length === backfillBatchSize) await queue.enqueue(BLOB_GC_JOB, now, { backfill: true });
  return uploads.length > 0;
}

async function expireAttachment(
  tx: Db,
  dialect: Dialect,
  keys: BoardKeys,
  blobs: (tx: Db) => Blobs,
  queue: ReturnType<typeof jobWriter>,
  id: string,
  now: number,
) {
  const [deleted] = await query(tx, dialect, attachmentStatements.deleteUnattached, {
    ...keys,
    id,
    cutoff: now - attachmentLifetime,
  });
  if (!deleted) return false;
  const key = { orgId: keys.orgId, sha256: String(deleted.sha256) };
  if (await blobReference(tx, dialect, key)) return true;
  await query(tx, dialect, attachmentStatements.adjustStoredAttachmentBytes, {
    ...keys,
    size: -Number(deleted.charge),
  });
  // Commit the row deletion before unlinking a SQLite file. On crash, this job can retry safely.
  if (dialect.name === "sqlite") await queue.enqueue(BLOB_GC_JOB, now, { sha256: key.sha256 });
  else {
    const object = await blobs(tx).delete(key);
    if (object) await queue.enqueue(OBJECT_GC_JOB, now, { object });
  }
  return true;
}

export async function foldAttachments(
  tx: Db,
  dialect: Dialect,
  keys: BoardKeys,
  message: number,
  attachments: readonly Attachment[],
) {
  for (const { id } of attachments) {
    const params = { ...keys, message, id };
    await query(tx, dialect, attachmentStatements.markAttachment, params);
    await query(tx, dialect, attachmentStatements.insertAttachmentTerm, params);
  }
}
