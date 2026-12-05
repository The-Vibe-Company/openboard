import type { ErrorCode } from "@openboard/contract";
import type { LogFields, Logger } from "./deps.ts";

const sensitiveKey =
  /token|secret|authorization|cookie|password|signature|signing[-_]?key|body|^text$|message[-_]?text/i;

export type LogLevel = "debug" | "info" | "warn" | "error";

const severity: Readonly<Record<LogLevel, number>> = Object.freeze({ debug: 0, info: 1, warn: 2, error: 3 });

export interface JsonLoggerOptions {
  /** The clock each line's `t` is read from, in epoch milliseconds. */
  readonly now: () => number;
  /** Minimum severity emitted; defaults to `"info"`. */
  readonly level?: LogLevel;
  /** Where each line goes; standard output unless a test collects them. */
  readonly write?: (line: string) => void;
}

/** Bound the length of an error diagnostic. The caller is responsible for its contents. */
export function errorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  return raw.length > 300 ? `${raw.slice(0, 300)}…` : raw;
}

/** The server's one logger (docs/codebase.md 5.4): one JSON object per line, `{ "t", "level", "msg", ...fields }`. */
export function jsonLogger(options: JsonLoggerOptions): Logger {
  const write = options.write ?? ((line: string) => console.log(line));
  const threshold = severity[options.level ?? "info"];
  const emit = (level: LogLevel) => (msg: string, fields?: LogFields) => {
    if (severity[level] < threshold) return;
    write(
      JSON.stringify({ t: options.now(), level, msg, ...fields }, (key, value) =>
        sensitiveKey.test(key) ? undefined : value,
      ),
    );
  };
  return { info: emit("info"), warn: emit("warn"), error: emit("error") };
}

/** `log` with `fields` added to every line it prints, so each line of one request carries its request ID. */
export function withFields(log: Logger, fields: LogFields): Logger {
  return {
    info: (message, more) => log.info(message, { ...fields, ...more }),
    warn: (message, more) => log.warn(message, { ...fields, ...more }),
    error: (message, more) => log.error(message, { ...fields, ...more }),
  };
}

/** What the request line says about one answer; filled in by the pipeline as each part becomes known. */
export interface RequestFields {
  /** The method and path, without the query. */
  req: string;
  /** The contract operation the route matched, or null when none did. */
  op: string | null;
  /** The organization slug the path names, or null outside a board. */
  org: string | null;
  /** Who the request was authenticated as, or null before authentication. */
  actor: string | null;
  /** The catalogued code of a caught error, or "internal" for an unexpected failure. */
  reason?: ErrorCode;
}

export function logRequest(log: Logger, fields: RequestFields, method: string, response: Response, ms: number): void {
  const { status, headers } = response;
  const length = headers.get("content-length");
  const txBytes =
    method === "HEAD" || status === 204 || status === 304
      ? 0
      : length !== null && /^\d+$/.test(length)
        ? Number(length)
        : undefined;
  const level = status >= 500 ? "error" : status >= 400 ? "warn" : "info";
  log[level]("request", {
    ...fields,
    status,
    ms,
    ...(txBytes !== undefined && Number.isSafeInteger(txBytes) && { tx_bytes: txBytes }),
    ...(status === 304 && { cache: "304" }),
  });
}
