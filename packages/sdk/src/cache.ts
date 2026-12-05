const MAX_ENTRIES = 32;
const MAX_ENTRY_LENGTH = 512 * 1024;
const MAX_CACHE_BYTES = 4 * 1024 * 1024;
type CachedRead = { readonly tag: string; readonly json: string; readonly bytes: number };

export function readCache() {
  const entries = new Map<string, CachedRead>();
  const encoder = new TextEncoder();
  let totalBytes = 0;
  function remove(url: string): void {
    const previous = entries.get(url);
    if (previous) totalBytes -= previous.bytes;
    entries.delete(url);
  }
  return {
    get: (url: string) => entries.get(url),
    save(url: string, response: Response, json: string): void {
      remove(url);
      const tag = response.headers.get("etag");
      const cacheControl = response.headers.get("cache-control") ?? "";
      if (!tag || json.length > MAX_ENTRY_LENGTH || /\bno-store\b/i.test(cacheControl)) return;
      const bytes = encoder.encode(json).byteLength;
      if (bytes > MAX_ENTRY_LENGTH) return;
      for (const oldest of entries.keys()) {
        if (entries.size < MAX_ENTRIES && totalBytes + bytes <= MAX_CACHE_BYTES) break;
        remove(oldest);
      }
      entries.set(url, { tag, json, bytes });
      totalBytes += bytes;
    },
  };
}
