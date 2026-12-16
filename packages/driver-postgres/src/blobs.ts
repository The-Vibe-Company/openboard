import { attachmentStatements, type Db, decodeBlob, postgresText, query } from "@openboard/driver-sql";
import type { Blobs } from "@openboard/ports";
import { liveObjects, type ObjectConfig, readObject } from "./objects.ts";

export function postgresBlobs(db: Db, config?: ObjectConfig, now: () => number = Date.now): Blobs {
  return {
    ...(config && { objects: liveObjects(db, config, now) }),
    async put(key, bytes, at, zstd, object) {
      const [added] = await query(db, postgresText, attachmentStatements.insertBlob, {
        ...key,
        size: bytes.length,
        data: object ? new Uint8Array() : (zstd ?? bytes),
        object: object ?? null,
        encoding: zstd ? "zstd" : null,
        at,
      });
      if (object && !added) throw new Error("Attachment object was not published");
    },
    async delete(key) {
      const [removed] = await query(db, postgresText, attachmentStatements.deleteBlob, { ...key });
      if (typeof removed?.object_id === "string") return removed.object_id;
    },
    async get(key) {
      const [row] = await query(db, postgresText, attachmentStatements.getBlob, { ...key });
      if (!row) return null;
      if (row.from_backup) return readObject(config, key, null, Number(row.size), false);
      if (typeof row.object_id === "string")
        return readObject(config, key, row.object_id, Number(row.size), row.encoding === "zstd");
      if (!(row.data instanceof Uint8Array)) throw new Error("expected bytea for a stored blob");
      const source = new Blob([Uint8Array.from(row.data)]);
      if (row.encoding === null) return source.stream();
      if (row.encoding !== "zstd") throw new Error("Unknown attachment encoding");
      return decodeBlob(source, key.sha256, Number(row.size));
    },
  };
}
