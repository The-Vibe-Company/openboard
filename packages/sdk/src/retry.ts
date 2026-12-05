import type { Operation } from "@openboard/contract";
import { BoardError, ResponseError } from "./errors.ts";
import { WebPageError } from "./web-page.ts";

export interface RetryDeps {
  readonly now?: () => number;
  readonly random?: () => number;
  readonly sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
}

export function isTransient(error: unknown): boolean {
  if (error instanceof WebPageError) return false;
  if (error instanceof ResponseError) return [429, 502, 503, 504].includes(error.status);
  return error instanceof BoardError && (error.code === "unreachable" || error.code === "unavailable");
}

export function canReplay(operation: Operation, input: Readonly<Record<string, unknown>>): boolean {
  // A caller managing a long poll owns its cursor, deadline and retry budget.
  if (operation.name === "readEvents" && typeof input.wait === "number" && input.wait > 0) return false;
  // These can emit another event, extend a timer or fail a precondition after success.
  if (
    operation.name === "labelMessage" ||
    operation.name === "showTyping" ||
    (operation.name === "deleteMessage" && input.revision !== undefined)
  )
    return false;
  if (operation.effects.idempotent || operation.effects.readOnly) return true;
  switch (operation.name) {
    case "claimTask":
      return typeof input.token === "string";
    case "claimConnection":
      return typeof input.idempotencyKey === "string";
    case "createTask":
      // Replay returns the task without its original claim credentials.
      return input.claim !== true && typeof input.id === "string";
    case "postMessage":
    case "createTaskBatch":
      return typeof input.id === "string";
    default:
      return false;
  }
}

export function retryDelayMs(attempt: number, random: () => number = Math.random): number {
  return Math.round(Math.min(10_000, 250 * 2 ** Math.min(attempt, 16)) * (0.5 + random() / 2));
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal?.addEventListener("abort", finish, { once: true });
  });
}
