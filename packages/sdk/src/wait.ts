import type { Client } from "./client.ts";
import { BoardError } from "./errors.ts";
import type { BoardEvent } from "./live.ts";
import { isTransient, type RetryDeps, retryDelayMs, sleep } from "./retry.ts";

export type WaitOptions = Omit<Parameters<Client["readEvents"]>[0], "wait" | "last"> & {
  readonly signal?: AbortSignal;
  /** Time to wait in milliseconds. Defaults to 30 minutes. */
  readonly timeoutMs?: number;
};

/** Wait for the next matching event, or return undefined on timeout or cancellation. */
export async function wait(
  client: Pick<Client, "readEvents">,
  { signal, timeoutMs = 30 * 60 * 1000, after, ...filters }: WaitOptions = {},
  { now = Date.now, sleep: pause = sleep, random = Math.random }: RetryDeps = {},
): Promise<BoardEvent | undefined> {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 2_147_483_647) {
    throw new RangeError("timeoutMs must be an integer from 0 to 2147483647");
  }
  const deadline = now() + timeoutMs;
  const timeout = AbortSignal.timeout(timeoutMs);
  const active = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let attempt = 0;
  while (!active.aborted) {
    const remaining = deadline - now();
    if (remaining <= 0) return;
    // Take a head snapshot before parking so a lost response cannot move the starting cursor.
    let page: Awaited<ReturnType<Client["readEvents"]>>;
    try {
      page = await client.readEvents(
        { ...filters, after, wait: after === undefined ? 0 : Math.min(120, remaining / 1000) },
        { signal: active, retry: false },
      );
    } catch (error) {
      if (active.aborted) return;
      // A fetch can also break while the response body is being read.
      if (error instanceof BoardError ? !isTransient(error) : !isTransportError(error)) throw error;
      const retryAfter = error instanceof BoardError ? (error.retryAfter ?? 0) * 1000 : 0;
      const timeLeft = deadline - now();
      if (timeLeft <= 0) return;
      await pause(Math.min(timeLeft, Math.max(retryDelayMs(attempt++, random), retryAfter)), active);
      continue;
    }
    if (active.aborted || now() >= deadline) return;
    if (page.events[0]) return page.events[0];
    after = page.cursor;
    attempt = 0;
  }
}

function isTransportError(error: unknown): boolean {
  return error instanceof TypeError || (error instanceof Error && "code" in error);
}
