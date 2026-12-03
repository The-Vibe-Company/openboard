import type { StoreMetrics, WebhookOutcome } from "@openboard/ports";
import type { render } from "./sql.ts";

/** A value a statement binds or a row holds; JSON is `TEXT`, booleans `0`/`1`, times milliseconds (data-model "DDL"). */
export type SqlValue = string | number | bigint | null | Uint8Array;
export type Row = Readonly<Record<string, SqlValue>>;

/** The engine-neutral connection the shared views run on; each driver implements it over its own client. */
export interface Db {
  readonly render?: typeof render;
  /** Register an outcome to publish after this transaction commits. */
  webhookOutcome?(outcome: WebhookOutcome): void;
  /** Measure the first board lock statement, including the preceding write mutex wait on SQLite. */
  measureBoardLock?<T>(work: () => Promise<T>): Promise<T>;
  /** Runs one statement with positional values and returns its rows (none for a write without `RETURNING`). */
  query(text: string, values: readonly SqlValue[]): Promise<Row[]>;
  /**
   * Runs `fn` in one transaction that commits when it resolves and rolls back when it throws. Writes are serialized:
   * SQLite takes the process write mutex and `BEGIN IMMEDIATE`; Postgres locks the board row in the first statement.
   */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>;
}

/** Buffer webhook outcomes until commit so a rolled back attempt contributes no samples. */
export function withWebhookMetrics(db: Db, current: () => StoreMetrics | undefined): Db {
  return {
    ...db,
    async transaction<T>(fn: (tx: Db) => Promise<T>) {
      const observe = current()?.webhook;
      if (!observe) return db.transaction(fn);
      let outcomes: WebhookOutcome[] | undefined;
      const result = await db.transaction((tx) =>
        fn({
          ...tx,
          webhookOutcome(outcome) {
            outcomes ??= [];
            outcomes.push(outcome);
          },
        }),
      );
      outcomes?.forEach(observe);
      return result;
    },
  };
}

/** What differs between the engines in the shared SQL text (docs/data-model.md "The store port"). */
export interface Dialect {
  readonly name: "sqlite" | "postgres";
  /** The placeholder of the `index`-th value, from 1: `$1` or `?`. */
  placeholder(index: number): string;
  /** Ends the head read that opens a board write: ` FOR UPDATE` on Postgres, nothing on SQLite. */
  readonly lockSuffix: string;
  /** Announces the updated head in the same statement on Postgres, with no extra round trip. */
  readonly notifyHeadSuffix: string;
  /**
   * The server's timeline, read with the board lock (D37), `0` where there is none. Postgres reads the timeline WAL is
   * written on, the first 8 hex digits of the current WAL file name: it changes at promotion, while the checkpoint
   * timeline (`pg_control_checkpoint()`) lags until the new primary's first checkpoint completes.
   */
  readonly serverTimeline: string;
}

/** The dialect the registry is written in, and the one Postgres runs. */
export const postgresText: Dialect = Object.freeze({
  name: "postgres",
  placeholder: (index: number) => `$${index}`,
  lockSuffix: " FOR UPDATE",
  notifyHeadSuffix: " RETURNING (SELECT pg_notify('ob_events', boards.id::text || ':' || boards.head::text))",
  serverTimeline: "('x' || substr(pg_walfile_name(pg_current_wal_lsn()), 1, 8))::bit(32)::bigint",
});
