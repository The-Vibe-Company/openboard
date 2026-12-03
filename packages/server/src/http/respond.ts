import { createHash } from "node:crypto";
import type { Operation } from "@openboard/contract";

const JSON_TYPE = {
  "content-type": "application/json; charset=utf-8",
  "x-content-type-options": "nosniff",
};

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_TYPE });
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
    if (inQuotes && ch === "\\") {
      i += 1;
      continue;
    }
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
  const serialized = JSON.stringify(body);
  const etag = weakEtag(serialized);
  const headers = new Headers(JSON_TYPE);
  headers.set("etag", etag);
  headers.set("cache-control", "private, no-cache");
  if (vary.length > 0) mergeVary(headers, ...vary);
  if (
    status === 200 &&
    (request.method === "GET" || request.method === "HEAD") &&
    matchesIfNoneMatch(request.headers.get("if-none-match"), etag)
  ) {
    headers.delete("content-type");
    return new Response(null, { status: 304, headers });
  }
  return new Response(request.method === "HEAD" ? null : serialized, { status, headers });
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
    return new Response(output, {
      status: code,
      headers: { "content-type": "text/plain; version=0.0.4", "cache-control": "no-store" },
    });
  }
  return new Response(output, {
    status: code,
    headers: {
      "content-type": responseType,
      "cache-control": "public, max-age=86400",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    },
  });
}
