const MAX_ENTRIES = 32;
const MAX_ENTRY_LENGTH = 64 * 1024;
type CachedRead = { readonly tag: string; readonly json: string };

export function readCache() {
  const entries = new Map<string, CachedRead>();
  return {
    get: (url: string) => entries.get(url),
    save(url: string, response: Response, json: string): void {
      entries.delete(url);
      const tag = response.headers.get("etag");
      const cacheControl = response.headers.get("cache-control") ?? "";
      if (!tag || json.length > MAX_ENTRY_LENGTH || /\bno-store\b/i.test(cacheControl)) return;
      entries.set(url, { tag, json });
      const oldest = entries.keys().next();
      if (entries.size > MAX_ENTRIES && !oldest.done) entries.delete(oldest.value);
    },
  };
}
