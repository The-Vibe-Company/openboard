import { BoardError } from "@openboard/contract";
import type { BlobKey, Blobs, BoardKeys } from "@openboard/ports";
import type { Db, Dialect } from "../../db.ts";
import { query, sql } from "../../sql.ts";
import { compressBlob, compressionThreshold, decodeBlob } from "./codec.ts";
import { attachmentStatements as s, blobReference } from "./index.ts";

export const repackStatements = {
  enableBlobCompression: sql`UPDATE orgs SET blob_compression = 'zstd' FROM boards b
    WHERE b.org_id = ${"orgId"} AND orgs.id = b.org_id`,
  nextUnpacked: sql`SELECT board_id, sha256, size, at FROM attachments
    WHERE org_id = ${"orgId"} AND sha256 > ${"after"} AND stored_size IS NULL AND size >= ${"minimum"}
    ORDER BY sha256 LIMIT 1`,
  replaceBlob: sql`UPDATE blobs SET encoding = 'zstd', data = ${"data"}
    WHERE org_id = ${"orgId"} AND sha256 = ${"sha256"} AND encoding IS NULL
      AND object_id IS NULL AND from_backup IS NULL RETURNING size`,
  setStoredSize: sql`UPDATE attachments SET stored_size = ${"storedSize"}
    WHERE org_id = ${"orgId"} AND sha256 = ${"sha256"}`,
};

export async function setBlobCharge(
  tx: Db,
  dialect: Dialect,
  key: BoardKeys & BlobKey,
  previous: number,
  storedSize: number,
) {
  await query(tx, dialect, repackStatements.setStoredSize, { ...key, storedSize });
  const size = storedSize - previous;
  if (size) await query(tx, dialect, s.adjustStoredAttachmentBytes, { ...key, size });
}

/** Read and verify one bounded file outside the lock. The transaction rechecks GC and competing operators. */
export async function repackAttachments(
  db: Db,
  dialect: Dialect,
  orgId: number,
  blobs: (tx: Db) => Blobs,
  restoring = false,
) {
  let after = "";
  let compressed = 0;
  let savedBytes = 0;
  for (;;) {
    const [file] = await query(db, dialect, repackStatements.nextUnpacked, {
      orgId,
      after,
      minimum: compressionThreshold,
    });
    if (!file) return { compressed, savedBytes };
    after = String(file.sha256);
    const key = { orgId, boardId: Number(file.board_id), sha256: after };
    const source = await blobs(db).get(key);
    if (!source) {
      if (!(await blobReference(db, dialect, key))) continue;
      throw new BoardError("invalid_request", "Missing attachment during compression");
    }
    const bytes = await new Response(source).bytes();
    if (bytes.length !== Number(file.size) || Bun.CryptoHasher.hash("sha256", bytes, "hex") !== key.sha256) {
      throw new BoardError("invalid_request", "Attachment failed its integrity check");
    }
    const packed = await compressBlob(bytes);
    if (packed) await decodeBlob(new Blob([Uint8Array.from(packed)]), key.sha256, bytes.length);
    const write = async (tx: Db) => {
      const [org] = await query(tx, dialect, s.attachmentLockOrg, key);
      if (!org || org.deleted_at != null) throw new BoardError("not_found", "organization not found");
      if (org.blob_compression !== "zstd") throw new Error("Attachment compression has not been enabled");
      const current = await blobReference(tx, dialect, key);
      if (!current || current.stored_size != null) return 0;
      if (packed) {
        if (dialect.name === "sqlite") await blobs(tx).put(key, bytes, Number(file.at), packed);
        else {
          const [changed] = await query(tx, dialect, repackStatements.replaceBlob, { ...key, data: packed });
          if (Number(changed?.size) !== bytes.length) throw new Error("Stored blob changed during compression");
        }
      }
      const charge = packed?.length ?? bytes.length;
      await setBlobCharge(tx, dialect, key, bytes.length, charge);
      return bytes.length - charge;
    };
    // Hosted recovery already owns the organization lock and its encompassing transaction.
    const saved = restoring ? await write(db) : await db.transaction(write);
    if (saved > 0) compressed++;
    savedBytes += saved;
  }
}
