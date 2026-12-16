import { BoardError } from "@openboard/contract";
import { type BoardKeys, OBJECT_GC_JOB, type StagedObject } from "@openboard/ports";
import { type Db, postgresText } from "../../db.ts";
import { query, sql } from "../../sql.ts";

export const objectStatements = {
  enableObjectStorage: sql`UPDATE orgs SET blob_storage = 's3' FROM boards b
    WHERE b.org_id = ${"orgId"} AND orgs.id = b.org_id`,
  newBlobSettings: sql`SELECT o.blob_compression, o.blob_storage FROM orgs o JOIN boards b ON b.org_id = o.id
    WHERE b.org_id = ${"orgId"} AND b.id = ${"boardId"} AND o.deleted_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM attachments WHERE org_id = ${"orgId"} AND sha256 = ${"sha256"})`,
  reserveObject: sql`INSERT INTO jobs (org_id, board_id, kind, available_at, payload)
    SELECT ${"orgId"}, ${"boardId"}, ${"kind"}, ${"until"}, ${"payload"} FROM boards b JOIN orgs o ON o.id = b.org_id
    WHERE b.org_id = ${"orgId"} AND b.id = ${"boardId"} AND o.blob_storage = 's3' AND o.deleted_at IS NULL RETURNING id`,
  commitObject: sql`DELETE FROM jobs WHERE org_id = ${"orgId"} AND board_id = ${"boardId"}
    AND kind = ${"kind"} AND id = ${"jobId"} AND instance_id IS NULL AND payload = ${"payload"}
    AND available_at = ${"until"} AND available_at > ${"now"} RETURNING id`,
  inlineBlobs: sql`SELECT b.sha256, MIN(a.board_id) AS board_id, MAX(a.stored_size) AS charge FROM blobs b JOIN attachments a
    ON a.org_id = b.org_id AND a.sha256 = b.sha256
    WHERE b.org_id = ${"orgId"} AND b.sha256 > ${"after"} AND b.object_id IS NULL
    GROUP BY b.sha256 ORDER BY b.sha256 LIMIT 32`,
  moveBlob: sql`UPDATE blobs SET data = ${"empty"}, object_id = ${"object"}, from_backup = NULL, encoding = ${"storedEncoding"}
    WHERE org_id = ${"orgId"} AND sha256 = ${"sha256"} AND object_id IS NULL
      AND COALESCE(encoding, '') = ${"encoding"} AND size = ${"size"} AND at = ${"at"} RETURNING sha256`,
};

/** Persist cleanup before writing an immutable generation. A crash or lost race leaves the job live. */
export async function reserveObject(db: Db, keys: BoardKeys, object: string, now: number): Promise<StagedObject> {
  const until = now + 15 * 60_000;
  const [job] = await query(db, postgresText, objectStatements.reserveObject, {
    ...keys,
    kind: OBJECT_GC_JOB,
    until,
    payload: JSON.stringify({ object }),
  });
  if (!job) throw new BoardError("not_found", "Organization is not available for object storage");
  return { object, jobId: String(job.id), until };
}

/** Consume the reservation in the same transaction that publishes the generation. */
export async function commitObject(tx: Db, keys: BoardKeys, staged: StagedObject, now: number) {
  const [job] = await query(tx, postgresText, objectStatements.commitObject, {
    ...keys,
    ...staged,
    kind: OBJECT_GC_JOB,
    now,
    payload: JSON.stringify({ object: staged.object }),
  });
  if (!job) throw new BoardError("unavailable", "Attachment reservation expired");
}
