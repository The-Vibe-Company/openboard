import { ResponseError } from "./errors.ts";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const htmlStarts = ["<!doctype html", "<html"];
const MAX_PREFIX_LENGTH = 512;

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

export function startsWithHtml(text: string): boolean {
  return /^(?:<!doctype html|<html)(?=[\s/>]|$)/i.test(text.trimStart());
}

/** Look for an HTML signature without delaying an event stream or buffering an entire raw response. */
export function webPagePrefix(response: Response, now: () => number, root: URL) {
  let prefix = "";
  let remaining = MAX_PREFIX_LENGTH;
  return (chunk: string, done: boolean): boolean => {
    if (remaining === 0) return false;
    prefix = (prefix + chunk.slice(0, remaining)).trimStart().toLowerCase();
    remaining = Math.max(0, remaining - chunk.length);
    if (!done && remaining > 0 && htmlStarts.some((start) => start.startsWith(prefix))) return true;
    remaining = 0;
    if (startsWithHtml(prefix)) throw new WebPageError(response, now, root);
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
    for (;;) {
      const { done, value } = await reader.read();
      if (!inspect(decoder.decode(value, { stream: !done }), done)) return;
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}
