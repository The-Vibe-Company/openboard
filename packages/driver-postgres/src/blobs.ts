import { attachmentStatements, type Db, decodeBlob, postgresText, query } from "@openboard/driver-sql";
import type { Blobs } from "@openboard/ports";

export function postgresBlobs(db: Db): Blobs {
  return {
    async put(key, bytes, at, zstd) {
      await query(db, postgresText, attachmentStatements.insertBlob, {
        ...key,
        size: bytes.length,
        data: zstd ?? bytes,
        encoding: zstd ? "zstd" : null,
        at,
      });
    },
    async delete(key) {
      await query(db, postgresText, attachmentStatements.deleteBlob, { ...key });
    },
    async get(key) {
      const [row] = await query(db, postgresText, attachmentStatements.getBlob, { ...key });
      if (!row) return null;
      if (!(row.data instanceof Uint8Array)) throw new Error("expected bytea for a stored blob");
      const source = new Blob([Uint8Array.from(row.data)]);
      if (row.encoding === null) return source.stream();
      if (row.encoding !== "zstd") throw new Error("Unknown attachment encoding");
      return decodeBlob(source, key.sha256, Number(row.size));
    },
  };
}
