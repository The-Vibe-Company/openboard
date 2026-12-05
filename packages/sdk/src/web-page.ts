import { ResponseError } from "./errors.ts";

const loopback = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const htmlStarts = ["<!doctype html", "<html"];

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

/** Inspect the prefix of a raw response while preserving its body for the caller. */
export async function checkWebPagePrefix(response: Response, now: () => number, root: URL): Promise<void> {
  const reader = response.clone().body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let prefix = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      prefix = (prefix + decoder.decode(value, { stream: !done })).trimStart().toLowerCase();
      if (done || !htmlStarts.some((start) => start.startsWith(prefix))) {
        if (startsWithHtml(prefix)) throw new WebPageError(response, now, root);
        return;
      }
    }
  } finally {
    void reader.cancel().catch(() => {});
  }
}
