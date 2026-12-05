import { ORG_PURGE_RETENTION_MS } from "@openboard/core";
import { claimJob, type Db, dueJobMetrics, jobWake, nextJob, postgresText, releaseJobs } from "@openboard/driver-sql";
import type { Jobs, JobSchedule } from "@openboard/ports";
import type { SQL } from "bun";

type Watcher = ReturnType<typeof jobWake>;

export function postgresJobs(sql: Pick<SQL, "listen">, db: Db, now: () => number): Jobs & { close(): Promise<void> } {
  const watchers = new Map<Watcher, readonly string[]>();
  let listener: ReturnType<SQL["listen"]> | undefined;
  let cancelRetry: (() => void) | undefined;
  let listening = false;
  let closed = false;
  let closing: Promise<void> | undefined;

  function connect(schedule: JobSchedule) {
    listener = sql.listen(
      "ob_jobs",
      (payload) => {
        for (const [watcher, kinds] of watchers) notify(payload, kinds, watcher);
      },
      () => {
        // Bun calls onListen after the initial subscription and after each re-subscription.
        if (closed) return;
        listening = true;
        for (const watcher of watchers.keys()) {
          try {
            watcher.refresh();
          } catch {
            // Other watchers still need to refresh after reconnecting.
          }
        }
      },
    );
    void listener.catch(() => {
      listener = undefined;
      listening = false;
      if (closed || watchers.size === 0) return;
      cancelRetry = schedule(1_000, () => {
        cancelRetry = undefined;
        if (!closed && watchers.size > 0) connect(schedule);
      });
    });
  }

  return {
    dueMetrics: dueJobMetrics(db, postgresText),
    claim: claimJob(db, postgresText),
    release: releaseJobs(db, postgresText),
    watch(kinds, schedule, wake) {
      if (closed) return () => {};
      const watcher = jobWake(now, schedule, () => nextJob(db, postgresText, kinds, now()), wake);
      watchers.set(watcher, kinds);
      if (!listener && !cancelRetry) connect(schedule);
      else if (listening) watcher.refresh();
      return () => {
        watchers.delete(watcher);
        watcher.stop();
        if (watchers.size === 0) {
          cancelRetry?.();
          cancelRetry = undefined;
        }
      };
    },
    close() {
      if (!closing) {
        closed = true;
        cancelRetry?.();
        for (const watcher of watchers.keys()) watcher.stop();
        watchers.clear();
        closing = Promise.resolve(listener)
          .catch(() => undefined)
          .then((subscription) => subscription?.unlisten());
      }
      return closing;
    },
  };
}

function notify(payload: string, kinds: readonly string[], watcher: Watcher) {
  try {
    if (payload === "") {
      // A previous release emits an empty wake for near-due jobs during a rolling deploy.
      watcher.refresh();
      return;
    }
    const job: unknown = JSON.parse(payload);
    if (!Array.isArray(job)) return;
    const [kind, at, origin] = job;
    if (kinds.includes(kind) && Number.isSafeInteger(at)) {
      if (origin === "refresh") watcher.refresh();
      else watcher.notify(origin === "tombstone" ? at + ORG_PURGE_RETENTION_MS : at);
    }
  } catch {
    // Ignore malformed notifications and isolate throwing watchers.
  }
}
