import { ATTACHMENT_BYTES } from "@openboard/contract";

export const compressionThreshold = 512;

/** Only the server creates frames. A client-supplied archive is ordinary file content. */
export async function compressBlob(bytes: Uint8Array) {
  if (bytes.length < compressionThreshold || bytes.length > ATTACHMENT_BYTES) return undefined;
  const compressed = await Bun.zstdCompress(bytes, { level: 3 });
  return compressed.length < bytes.length ? compressed : undefined;
}

/** Bound decoded bytes and verify the original content address before serving or shipping a file. */
export async function decodeBlob(source: Blob, sha256: string, size?: number) {
  const decoded = source.stream().pipeThrough(new DecompressionStream("zstd"));
  const hash = new Bun.CryptoHasher("sha256");
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let length = 0;
  for await (const chunk of decoded) {
    length += chunk.byteLength;
    if (length > ATTACHMENT_BYTES) throw new Error("Stored attachment exceeds the upload limit");
    hash.update(chunk);
    parts.push(Uint8Array.from(chunk));
  }
  if ((size !== undefined && length !== size) || hash.digest("hex") !== sha256) {
    throw new Error("Stored attachment failed its integrity check");
  }
  return new Blob(parts).stream();
}
