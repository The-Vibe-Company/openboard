import { expect, test } from "bun:test";
import { readCache } from "../src/cache.ts";

const maxEntryBytes = 512 * 1024;
const cacheable = new Response(null, { headers: { etag: 'W/"fixture"' } });

test("caches up to 512 KiB measured in UTF-8 bytes", () => {
  const cache = readCache();
  const json = `"${"é".repeat(maxEntryBytes / 2 - 1)}"`;
  cache.save("exact", cacheable, json);
  cache.save("oversized", cacheable, `${json} `);
  expect(cache.get("exact")?.json).toBe(json);
  expect(cache.get("oversized")).toBeUndefined();
});

test("evicts the oldest reads to keep at most 4 MiB after adds and replacements", () => {
  const cache = readCache();
  const json = `"${"x".repeat(maxEntryBytes - 2)}"`;
  for (let i = 0; i < 8; i++) cache.save(String(i), cacheable, json);
  expect(cache.get("0")?.json).toBe(json);
  cache.save("8", cacheable, json);
  expect(cache.get("0")).toBeUndefined();
  cache.save("1", cacheable, json);
  expect(cache.get("2")?.json).toBe(json);
  cache.save("9", cacheable, json);
  expect(cache.get("1")?.json).toBe(json);
  expect(cache.get("2")).toBeUndefined();

  const noStore = new Response(null, { headers: { etag: 'W/"fixture"', "cache-control": "private, no-store" } });
  cache.save("3", noStore, json);
  expect(cache.get("3")).toBeUndefined();
  cache.save("10", cacheable, json);
  expect(cache.get("4")?.json).toBe(json);
});
