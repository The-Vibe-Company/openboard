import { createHash } from "node:crypto";
import type { Operation } from "@openboard/contract";

const JSON_TYPE = {
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
};

const MIN_COMPRESS_BYTES = 1024;

function preferredEncoding(value: string) {
  // Match the static asset negotiation: explicit preferences override the wildcard and zero forbids a coding.
  const priorities = new Map<string, number>();
  for (const entry of value.toLowerCase().split(",")) {
    const [name, parameter] = entry.trim().split(/\s*;\s*/, 2);
    if (!name) continue;
    const quality = parameter === undefined ? 1 : Number(/^q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?)$/.exec(parameter)?.[1]);
    if (Number.isFinite(quality)) priorities.set(name, quality);
  }
  const wildcard = priorities.get("*") ?? 0;
  const gzip = priorities.get("gzip") ?? wildcard;
  const br = priorities.get("br") ?? wildcard;
  const quality = Math.max(gzip, br);
  if (quality === 0 || quality < (priorities.get("identity") ?? 0)) return;
  return gzip >= br ? "gzip" : "br";
}

function textResponse(body: string | undefined, status: number, headers: Headers): Response {
  const length = body === undefined ? 0 : Buffer.byteLength(body);
  headers.set("content-length", String(length));
  return new Response(body, { status, headers });
}

export async function compressResponse(response: Response, request: Request): Promise<Response> {
  const { body, headers, status } = response;
  const type = headers.get("content-type")?.split(";", 1)[0];
  if (type !== "application/json" && type !== "text/plain" && type !== "image/svg+xml") return response;
  if (headers.has("content-disposition") || headers.has("content-encoding")) return response;
  mergeVary(headers, "Accept-Encoding");
  const length = Number(headers.get("content-length"));
  if (!body || !Number.isSafeInteger(length) || length < MIN_COMPRESS_BYTES) return response;
  const encoding = preferredEncoding(request.headers.get("accept-encoding") ?? "");
  if (!encoding) return response;
  const format = encoding === "br" ? "brotli" : "gzip";
  const compressed = await new Response(body.pipeThrough(new CompressionStream(format, { level: 4 }))).bytes();
  headers.set("content-encoding", encoding);
  headers.set("content-length", String(compressed.byteLength));
  return new Response(compressed, { status, headers });
}

export function json(body: unknown, status = 200): Response {
  return textResponse(JSON.stringify(body), status, new Headers(JSON_TYPE));
}

export function weakEtag(body: string): string {
  return `W/"${createHash("sha256").update(body).digest("base64url").slice(0, 24)}"`;
}

function opaqueTag(tag: string): string | null {
  const trimmed = tag.trim();
  const unprefixed = trimmed.startsWith("W/") ? trimmed.slice(2) : trimmed;
  return unprefixed.length >= 2 && unprefixed.startsWith('"') && unprefixed.endsWith('"') ? unprefixed : null;
}

/** RFC 9110 §13.1.2 weak comparison for `If-None-Match` against a current entity-tag. */
export function matchesIfNoneMatch(header: string | null, etag: string): boolean {
  if (!header) return false;
  const trimmed = header.trim();
  if (trimmed === "*") return true;
  const target = opaqueTag(etag);
  if (!target) return false;
  let inQuotes = false;
  let start = 0;
  for (let i = 0; i <= trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '"') inQuotes = !inQuotes;
    if (i === trimmed.length || (ch === "," && !inQuotes)) {
      if (opaqueTag(trimmed.slice(start, i)) === target) return true;
      start = i + 1;
    }
  }
  return false;
}

export function mergeVary(headers: Headers, ...values: readonly string[]): void {
  const existing = (headers.get("vary") ?? "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
  const seen = new Set(existing.map((entry) => entry.toLowerCase()));
  for (const value of values) {
    for (const part of value.split(",")) {
      const trimmed = part.trim();
      if (!trimmed || seen.has(trimmed.toLowerCase())) continue;
      seen.add(trimmed.toLowerCase());
      existing.push(trimmed);
    }
  }
  if (existing.length > 0) headers.set("vary", existing.join(", "));
}

/** Stateless weak ETag JSON response that honors `If-None-Match` with `304 Not Modified` and preserves `Vary`. */
export function conditionalJson(body: unknown, request: Request, status = 200, vary: readonly string[] = []): Response {
  // The board cursor can advance independently of this read. Preserve it in the full response.
  const hasCursor = typeof body === "object" && body !== null && Object.hasOwn(body, "cursor");
  const representation = hasCursor ? { ...(body as { cursor?: unknown }) } : undefined;
  if (representation) delete representation.cursor;
  const serialized = JSON.stringify(representation ?? body);
  const etag = weakEtag(serialized);
  const headers = new Headers(JSON_TYPE);
  headers.set("etag", etag);
  headers.set("cache-control", "private, no-cache");
  mergeVary(headers, ...vary, "Accept-Encoding");
  if (
    status === 200 &&
    (request.method === "GET" || request.method === "HEAD") &&
    matchesIfNoneMatch(request.headers.get("if-none-match"), etag)
  ) {
    headers.delete("content-type");
    return new Response(null, { status: 304, headers });
  }
  const response = textResponse(hasCursor ? JSON.stringify(body) : serialized, status, headers);
  return request.method === "HEAD" ? new Response(null, { status, headers: response.headers }) : response;
}

export function operationResponse({ responseType, status }: Operation, output: unknown): Response {
  const created =
    typeof status === "object" &&
    typeof output === "object" &&
    output !== null &&
    Reflect.get(output, status.createdWhen) === true;
  const code = typeof status === "object" ? (created ? 201 : 200) : (status ?? 200);
  if (responseType === "application/octet-stream") {
    if (!(output instanceof Response)) throw new TypeError("expected a streamed attachment");
    return output;
  }
  if (responseType === undefined) return json(output, code);
  if (responseType === "application/gzip") {
    if (!(output instanceof ReadableStream)) throw new TypeError("expected a streamed archive");
    return new Response(output, {
      status: code,
      headers: {
        "content-type": responseType,
        "content-disposition": 'attachment; filename="openboard-export.tar.gz"',
        "cache-control": "no-store",
        "x-content-type-options": "nosniff",
      },
    });
  }
  if (typeof output !== "string") throw new TypeError("expected a string response body");
  if (responseType === "text/plain") {
    return textResponse(
      output,
      code,
      new Headers({ "content-type": "text/plain; version=0.0.4", "cache-control": "no-store" }),
    );
  }
  return textResponse(
    output,
    code,
    new Headers({
      "content-type": responseType,
      "cache-control": "public, max-age=86400",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    }),
  );
}
