import { ATTACHMENT_BYTES, BoardError } from "@openboard/contract";
import {
  attachmentStatements,
  blobReference,
  commitObject,
  compressBlob,
  compressionThreshold,
  type Db,
  decodeBlob,
  objectStatements,
  postgresText,
  query,
  reserveObject,
  setBlobCharge,
} from "@openboard/driver-sql";
import type { BlobKey, Blobs, BoardKeys, Bucket } from "@openboard/ports";

export interface ObjectConfig {
  readonly bucket: Bucket;
  readonly newId: () => string;
}

type Objects = NonNullable<Blobs["objects"]>;

function path(orgId: number, object: string) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(object)) throw new Error("Invalid object generation");
  return `org/${orgId}/live/${object}`;
}

async function read(bucket: Bucket, key: string, limit: number) {
  const stream = await bucket.read(key);
  if (!stream) return null;
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  for await (const chunk of stream) {
    length += chunk.byteLength;
    if (length > limit || length > ATTACHMENT_BYTES) throw new Error("Oversized attachment object");
    parts.push(Uint8Array.from(chunk));
  }
  return new Blob(parts);
}

async function verified(blob: Blob, hash: string, size: number, compressed: boolean) {
  if (compressed) return decodeBlob(blob, hash, size);
  if (blob.size !== size || Bun.CryptoHasher.hash("sha256", await blob.bytes(), "hex") !== hash)
    throw new Error("Invalid attachment object");
  return blob.stream();
}

/** The caller must have a live database reference. A restored dump may predate collection of its generation. */
export async function readObject(
  config: ObjectConfig | undefined,
  key: BlobKey,
  object: string | null,
  size: number,
  compressed: boolean,
) {
  try {
    if (!config) throw new Error("Missing bucket");
    const live = object && (await read(config.bucket, path(key.orgId, object), size));
    if (live) return await verified(live, key.sha256, size, compressed);
    if (!/^[a-f0-9]{64}$/.test(key.sha256)) throw new Error("Invalid attachment key");
    const backup = await read(config.bucket, `org/${key.orgId}/blobs/sha256/${key.sha256}`, size);
    if (backup) return await verified(backup, key.sha256, size, false);
  } catch {
    // The provider error may include a signed URL.
  }
  throw new BoardError("unavailable", "Could not read the stored attachment");
}

export function liveObjects(db: Db, config: ObjectConfig, now: () => number): Objects {
  const { bucket, newId } = config;
  const stage: Objects["stage"] = async (key, data, size, compressed) => {
    const object = newId();
    const name = path(key.orgId, object);
    const reserved = await reserveObject(db, key, object, now());
    try {
      await bucket.put(name, data, reserved.until, "application/octet-stream");
      const copy = await read(bucket, name, data.byteLength);
      if (!copy || copy.size !== data.byteLength) throw new Error("Incomplete attachment object");
      if (
        compressed &&
        Bun.CryptoHasher.hash("sha256", await copy.bytes(), "hex") !== Bun.CryptoHasher.hash("sha256", data, "hex")
      )
        throw new Error("Stored encoding differs from the original");
      await verified(copy, key.sha256, size, compressed);
    } catch {
      throw new BoardError("unavailable", "Could not store and verify the attachment");
    }
    return reserved;
  };
  return {
    stage,
    async remove(orgId, object) {
      try {
        await bucket.delete(path(orgId, object));
      } catch {
        throw new BoardError("unavailable", "Could not remove the attachment object");
      }
    },
    migrate: (orgId) => migrate(db, orgId, stage, now, config),
  };
}

async function move(
  db: Db,
  key: BoardKeys & BlobKey,
  measured: boolean,
  stage: Objects["stage"],
  now: () => number,
  config: ObjectConfig,
) {
  const [row] = await query(db, postgresText, attachmentStatements.getBlob, key);
  if (!row || row.object_id != null) return null;
  const { at, size, encoding } = row;
  const data = row.from_backup
    ? await new Response(await readObject(config, key, null, Number(size), false)).bytes()
    : row.data;
  if (!(data instanceof Uint8Array) || (encoding !== null && encoding !== "zstd")) throw new Error("Invalid blob");
  const measure = !measured && Number(size) >= compressionThreshold && encoding === null;
  const packed = measure ? await compressBlob(data) : undefined;
  const payload = packed ?? data;
  const storedEncoding = packed ? "zstd" : encoding;
  const staged = await stage(key, payload, Number(size), storedEncoding === "zstd");
  return db.transaction(async (tx) => {
    const [org] = await query(tx, postgresText, attachmentStatements.attachmentLockOrg, key);
    if (org?.blob_storage !== "s3" || org.deleted_at != null) return null;
    const [changed] = await query(tx, postgresText, objectStatements.moveBlob, {
      ...key,
      at: Number(at),
      size: Number(size),
      encoding: encoding ?? "",
      storedEncoding,
      empty: new Uint8Array(),
      object: staged.object,
    });
    if (!changed) return null;
    await commitObject(tx, key, staged, now());
    if (measure) {
      const current = await blobReference(tx, postgresText, key);
      if (!current) throw new Error("Missing recovered attachment");
      await setBlobCharge(tx, postgresText, key, Number(current.stored_size ?? size), payload.byteLength);
    }
    return payload.byteLength;
  });
}

/** Bound memory and S3 traffic. Resume by scanning only the remaining inline hashes. */
async function migrate(db: Db, orgId: number, stage: Objects["stage"], now: () => number, config: ObjectConfig) {
  let after = "";
  let moved = 0;
  let bytes = 0;
  for (;;) {
    const rows = await query(db, postgresText, objectStatements.inlineBlobs, { orgId, after });
    if (!rows.length) return { moved, bytes };
    for (let i = 0; i < rows.length; i += 6) {
      const tasks = rows
        .slice(i, i + 6)
        .map(({ board_id, sha256, charge }) =>
          move(db, { orgId, boardId: Number(board_id), sha256: String(sha256) }, charge != null, stage, now, config),
        );
      for (const result of await Promise.allSettled(tasks)) {
        if (result.status === "rejected") throw result.reason;
        if (result.value !== null) {
          moved++;
          bytes += result.value;
        }
      }
    }
    after = String(rows.at(-1)?.sha256);
  }
}
