import { mkdir, mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { decodeBlob } from "@openboard/driver-sql";
import type { BlobKey, Blobs } from "@openboard/ports";

const absent = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";

function blobPath(root: string, key: BlobKey) {
  if (!Number.isSafeInteger(key.orgId) || !/^[0-9a-f]{64}$/.test(key.sha256)) throw new TypeError("invalid blob key");
  return join(root, "blobs", "org", String(key.orgId), "sha256", key.sha256);
}

/** Publish exactly the bytes measured in the staged database, including the encoding. */
export async function publishBlob(staged: string, destination: string, key: BlobKey) {
  const source = blobPath(staged, key);
  const target = blobPath(destination, key);
  const compressed = await Bun.file(source + ".zst").exists();
  if (!compressed && !(await Bun.file(source).exists())) return;
  const suffix = compressed ? ".zst" : "";
  await mkdir(dirname(target), { recursive: true, mode: 0o700 });
  await rename(source + suffix, target + suffix);
  await rm(compressed ? target : target + ".zst", { force: true });
}

export function sqliteBlobs(dir?: string): Blobs & { close(): Promise<void>; purgeOrg(orgId: number): Promise<void> } {
  let temporary: Promise<string> | undefined;
  function temporaryDirectory() {
    temporary ??= mkdtemp("openboard-blobs-");
    return temporary;
  }
  async function path(key: BlobKey) {
    return blobPath(dir ?? (await temporaryDirectory()), key);
  }
  return {
    async put(key, bytes, _at, zstd) {
      const base = await path(key);
      const file = zstd ? base + ".zst" : base;
      try {
        await stat(file);
        return;
      } catch (error) {
        if (!absent(error)) throw error;
      }
      const parent = dirname(file);
      await mkdir(parent, { recursive: true, mode: 0o700 });
      const staging = await mkdtemp(join(parent, ".tmp-"));
      const staged = join(staging, "blob");
      try {
        await writeFile(staged, zstd ?? bytes, { mode: 0o600, flush: true });
        await rename(staged, file);
        await rm(zstd ? base : base + ".zst", { force: true });
      } finally {
        await rm(staging, { recursive: true, force: true });
      }
    },
    async delete(key) {
      const base = await path(key);
      await rm(base, { force: true });
      await rm(base + ".zst", { force: true });
    },
    async get(key) {
      const base = await path(key);
      const compressed = Bun.file(base + ".zst");
      if (await compressed.exists()) return decodeBlob(compressed, key.sha256);
      const file = Bun.file(base);
      return (await file.exists()) ? file.stream() : null;
    },
    async purgeOrg(orgId) {
      const root = dir ?? (await temporary);
      if (root !== undefined) await rm(join(root, "blobs", "org", String(orgId)), { recursive: true, force: true });
    },
    async close() {
      if (temporary) await rm(await temporary, { recursive: true, force: true });
    },
  };
}
