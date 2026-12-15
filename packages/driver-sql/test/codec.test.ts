import { expect, test } from "bun:test";
import { ATTACHMENT_BYTES } from "@openboard/contract";
import { compressBlob, compressionThreshold, decodeBlob } from "../src/views/attachments/codec.ts";

const digest = (data: Uint8Array) => Bun.CryptoHasher.hash("sha256", data, "hex");

test("the codec leaves small and incompressible files unchanged", async () => {
  expect(await compressBlob(new Uint8Array(compressionThreshold - 1))).toBeUndefined();
  const data = new Uint8Array(compressionThreshold);
  for (let i = 0; i < data.length; i += 32) data.set(Bun.CryptoHasher.hash("sha256", String(i)), i);
  expect(await compressBlob(data)).toBeUndefined();
});

test("a full size upload round trips and an oversized frame fails before being served", async () => {
  const bytes = new Uint8Array(ATTACHMENT_BYTES);
  const packed = await compressBlob(bytes);
  if (!packed) throw new Error("expected a compressed file");
  const stream = await decodeBlob(new Blob([Uint8Array.from(packed)]), digest(bytes), bytes.length);
  expect(digest(await new Response(stream).bytes())).toBe(digest(bytes));
  const tooLarge = new Uint8Array(ATTACHMENT_BYTES + 1);
  const bad = new Blob([Uint8Array.from(await Bun.zstdCompress(tooLarge))]);
  await expect(decodeBlob(bad, digest(tooLarge))).rejects.toThrow("exceeds the upload limit");
});

test("a truncated frame, incorrect digest or mismatched size fails closed", async () => {
  const bytes = new Uint8Array(compressionThreshold);
  const packed = await compressBlob(bytes);
  if (!packed) throw new Error("expected a compressed file");
  const source = new Blob([Uint8Array.from(packed)]);
  await expect(decodeBlob(source.slice(0, -2), digest(bytes))).rejects.toThrow();
  await expect(decodeBlob(source, digest(bytes.slice(1)))).rejects.toThrow("integrity");
  await expect(decodeBlob(source, digest(bytes), bytes.length + 1)).rejects.toThrow("integrity");
});
