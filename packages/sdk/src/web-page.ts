import { ResponseError } from "./errors.ts";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const htmlStarts = ["<!doctype html", "<html"];
const HTML_SIGNATURE_LENGTH = Math.max(...htmlStarts.map((start) => start.length)) + 1;
const RAW_LOOKAHEAD_BYTES = 512;

export function boardRoot(url: string): URL | undefined {
  let address: URL;
  try {
    address = new URL(url);
  } catch {
    throw new TypeError(`not a board URL: ${url}`);
  }
  return address.pathname === "/" ? address : undefined;
}

export function mediaTypeOf(response: Response): string | undefined {
  return response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
}

/** A root URL served a web page and needs to be corrected before retrying. */
export class WebPageError extends ResponseError {
  constructor(response: Response, now: () => number, { origin, hostname }: URL) {
    super(response, now, "remote_error", `${origin} answered with a web page, not a board's API.`, {
      hint: loopback.has(hostname)
        ? `Use ${origin}/api/local/main (or ${origin}/api), where ob serve answers.`
        : `Use a board API URL such as ${origin}/api/<org>/<board>, or run ob login ${origin}.`,
    });
    // A cloned reader can still be open, so cancellation must not delay the error.
    void response.body?.cancel().catch(() => {});
  }
}

export function startsWithHtml(text: string, complete = true): boolean {
  const start = text.trimStart();
  const match = /^(?:<!doctype html|<html)(?=[\s/>]|$)/i.exec(start);
  return match !== null && (complete || match[0].length < start.length);
}

/** Inspect streamed chunks without retaining whitespace or waiting before parsing SSE frames. */
export function webPagePrefix(response: Response, now: () => number, root: URL) {
  let prefix: string | undefined = "";
  return (chunk: string, done: boolean): boolean => {
    if (prefix === undefined) return false;
    const next = prefix === "" ? chunk.trimStart() : chunk;
    const candidate = prefix + next.slice(0, HTML_SIGNATURE_LENGTH - prefix.length).toLowerCase();
    if (!done && htmlStarts.some((start) => start.startsWith(candidate))) {
      prefix = candidate;
      return true;
    }
    if (startsWithHtml(candidate, done)) throw new WebPageError(response, now, root);
    prefix = undefined;
    return false;
  };
}

/** Check a raw response where the caller needs to preserve the original body. */
export async function checkWebPagePrefix(response: Response, now: () => number, root: URL): Promise<void> {
  if (mediaTypeOf(response) === "text/html") throw new WebPageError(response, now, root);
  const reader = response.clone().body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  const inspect = webPagePrefix(response, now, root);
  try {
    let read = 0;
    while (read < RAW_LOOKAHEAD_BYTES) {
      const { done, value } = await reader.read();
      if (!inspect(decoder.decode(value, { stream: !done }), done)) return;
      read += value?.byteLength ?? 0;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}
