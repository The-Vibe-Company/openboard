import { BoardError } from "@openboard/contract";
import { createStatementRenderer, type Db, type Row } from "@openboard/driver-sql";
import { SQL } from "bun";
import type { StatementCounter } from "./counters.ts";

/**
 * docs/data-model.md "Postgres settings", sent as startup parameters rather than a session `SET` so every
 * connection the pool opens or reopens carries them (no session-pinned state, docs/architecture.md "Upgrade path").
 */
const SETTINGS = {
  statement_timeout: "5s",
  lock_timeout: "3s",
  idle_in_transaction_session_timeout: "10s",
  // Job picks stop at indexed candidates. Backlog estimates can otherwise pay JIT compilation on every pick.
  jit: "off",
} as const;

/** Seconds to wait for a connection before a request answers `unavailable` (docs/architecture.md "Availability"). */
const CONNECT_TIMEOUT = 3;

/**
 * Bun's own codes for a connection that could not open or was lost. A backend the server ends under a pending query
 * (`pg_terminate_backend`, a restart) surfaces from Bun's close handler as `ERR_POSTGRES_EXPECTED_REQUEST`.
 */
const LOST = new Set([
  "ERR_POSTGRES_EXPECTED_REQUEST",
  "ERR_POSTGRES_CONNECTION_CLOSED",
  "ERR_POSTGRES_CONNECTION_FAILED",
  "ERR_POSTGRES_CONNECTION_REFUSED",
  "ERR_POSTGRES_CONNECTION_TIMEOUT",
  "ERR_POSTGRES_IDLE_TIMEOUT",
  "ERR_POSTGRES_LIFETIME_TIMEOUT",
]);

/**
 * Server SQLSTATEs that mean "try again": shutdown or startup (57P01-57P03), no free connection slot (53300, as
 * instances reconnect after a restart), the three timeouts (statement 57014, lock 55P03, idle in transaction 25P03),
 * and class 08, connection exceptions.
 */
const RETRYABLE = new Set(["57P01", "57P02", "57P03", "53300", "57014", "55P03", "25P03"]);

/** The request pool: the settings above on every connection, failing fast when the database cannot be reached. */
export interface PoolOptions {
  readonly max?: number;
  readonly idleTimeoutMs?: number;
  readonly maxLifetimeMs?: number;
}

export function openPool(url: string, options: PoolOptions = {}): SQL {
  return new SQL(url, {
    max: options.max ?? 10,
    // Bun 1.4.3 can interrupt an active Postgres query when either client timeout expires.
    idleTimeout: (options.idleTimeoutMs ?? 0) / 1_000,
    maxLifetime: (options.maxLifetimeMs ?? 0) / 1_000,
    connectionTimeout: CONNECT_TIMEOUT,
    connection: { ...SETTINGS },
  });
}

/** True for a lost or unreachable connection and the three timeouts; a constraint violation or bug stays itself. */
export function isUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const { code, errno } = error as { code?: unknown; errno?: unknown };
  if (typeof code === "string" && LOST.has(code)) return true;
  return typeof errno === "string" && (RETRYABLE.has(errno) || errno.startsWith("08"));
}

/** Answers a database outage as upstream's retryable 503; rethrows everything else unchanged. */
async function guarded<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    if (!isUnavailable(error)) throw error;
    throw new BoardError("unavailable", "The board's storage is unavailable; try again.", {
      hint: "Retry the request; a write that carries an id is safe to repeat.",
    });
  }
}

/**
 * Runs the shared registry's positional queries on the pool or its reserved transaction connection. `counter`, when
 * given, counts every statement and wait, including transaction control.
 */
export function connection(
  sql: SQL,
  counter?: StatementCounter,
  boardLockObserver?: () => ((ms: number) => void) | undefined,
): Db {
  const render = createStatementRenderer();
  const run = (session: SQL, text: string, values: readonly unknown[]) => {
    return session.unsafe<Row[]>(text, [...values]);
  };
  return {
    render,
    query: (text, values) =>
      guarded(() => {
        counter?.count(true);
        return run(sql, text, values);
      }),
    transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
      return guarded(async () => {
        const result = await sql.begin(async (session) => {
          counter?.count(true); // BEGIN, sent before this callback runs.
          let batchOpen = false;
          const observe = boardLockObserver?.();
          const tx: Db = {
            render,
            ...(observe && {
              async measureBoardLock<T>(work: () => Promise<T>) {
                const started = performance.now();
                try {
                  return await work();
                } finally {
                  observe(performance.now() - started);
                }
              },
            }),
            query: async (text, values) => {
              if (counter) {
                // Bun serializes simple queries and queries with preparation disabled. Prepared queries
                // submitted together can share a pipeline once prepared on this connection.
                const pipelinable = sql.options.prepare !== false && values.length > 0;
                counter.count(!pipelinable || !batchOpen);
                if (pipelinable && !batchOpen) {
                  queueMicrotask(() => {
                    batchOpen = false;
                  });
                }
                batchOpen = pipelinable;
              }
              return run(session, text, values);
            },
            transaction: () => Promise.reject(new Error("a board write does not nest")),
          };
          try {
            const value = await fn(tx);
            counter?.count(true); // COMMIT, sent once this callback returns.
            return { value };
          } catch (error) {
            counter?.count(true); // ROLLBACK, sent once this callback throws.
            throw error;
          }
        });
        return result.value;
      });
    },
  };
}
