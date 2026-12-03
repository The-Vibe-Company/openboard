import { Database, SQLiteError, type SQLQueryBindings } from "bun:sqlite";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { BoardError } from "@openboard/contract";
import {
  createStatementRenderer,
  createViews,
  type Db,
  migrations,
  type Row,
  type SqlValue,
  withWebhookMetrics,
} from "@openboard/driver-sql";
import type { Store, StoreMetrics } from "@openboard/ports";
import { sqliteBlobs } from "./blobs.ts";
import { sqliteBroadcaster } from "./broadcaster.ts";
import type { StatementCounter } from "./counters.ts";
import { sqliteDialect } from "./dialect.ts";
import { sqliteJobs } from "./jobs.ts";
import { migrate } from "./migrate.ts";
import { type SnapshotOptions, snapshotBeforeMigration, startSnapshots } from "./snapshot.ts";

export type SqliteOptions =
  | { readonly memory: true }
  | ({ readonly dir: string; readonly sync?: "NORMAL" | "FULL" } & SnapshotOptions);

const PRAGMAS = [
  "foreign_keys = OFF",
  "temp_store = MEMORY",
  "cache_size = -16000",
  "mmap_size = 67108864",
  "journal_size_limit = 67108864",
  "wal_autocheckpoint = 1000",
];

function openDatabase(options: SqliteOptions, now: () => number): Database {
  const file = "dir" in options ? join(options.dir, "board.db") : ":memory:";
  let beforeMigration: ((version: number) => void) | undefined;
  if ("dir" in options) {
    mkdirSync(options.dir, { recursive: true, mode: 0o700 });
    // Create privately without opening an existing file outside SQLite's locking protocol.
    try {
      closeSync(openSync(file, "wx", 0o600));
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
      beforeMigration = (version) => snapshotBeforeMigration(file, join(options.dir, "backups"), version);
    }
  }

  const database = new Database(file, { readwrite: true, create: false, strict: true });
  try {
    database.run("PRAGMA busy_timeout = 5000");
    database.run("PRAGMA journal_mode = WAL");
    database.run(
      "dir" in options && options.sync === "FULL" ? "PRAGMA synchronous = FULL" : "PRAGMA synchronous = NORMAL",
    );
    for (const pragma of PRAGMAS) database.run(`PRAGMA ${pragma}`);
    migrate(database, migrations, now(), beforeMigration);
    database.run("PRAGMA optimize = 0x10002");
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

function unavailable(error: unknown): never {
  // The low byte of an extended SQLite result code identifies its primary failure.
  const retryable = [5, 6, 10, 13, 14]; // BUSY, LOCKED, IOERR, FULL, CANTOPEN
  if (error instanceof SQLiteError && retryable.includes(error.errno & 0xff)) {
    throw new BoardError("unavailable", "The board's storage is unavailable; try again.");
  }
  throw error;
}

function openReader(database: Database): Database {
  const reader = new Database(database.filename, { readonly: true, strict: true });
  try {
    reader.run("PRAGMA busy_timeout = 5000");
    return reader;
  } catch (error) {
    reader.close();
    throw error;
  }
}

function isRead(text: string): boolean {
  if (/^\s*(?:SELECT|VALUES)\b/i.test(text)) return true;
  if (!/^\s*WITH\b/i.test(text)) return false;
  // A CTE may prefix a write. Skip its parenthesized body plus quoted SQL and comments.
  const tokens =
    /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|[a-z_][\w$]*|[()]/gi;
  let depth = 0;
  for (const [token] of text.matchAll(tokens)) {
    if (token === "(") depth++;
    else if (token === ")") depth--;
    else if (depth === 0) {
      if (/^(?:SELECT|VALUES)$/i.test(token)) return true;
      if (/^(?:INSERT|UPDATE|DELETE|REPLACE)$/i.test(token)) return false;
    }
  }
  return false;
}

function rememberReadRoutes() {
  const routes = new Map<string, boolean>();
  return (text: string): boolean => {
    const prior = routes.get(text);
    if (prior !== undefined) return prior;
    const read = isRead(text);
    // Keep dynamically generated SQL from retaining memory for the life of the store.
    if (routes.size >= 512) routes.clear();
    routes.set(text, read);
    return read;
  };
}

/** WAL reads can run while a write transaction holds the writer's queue across awaits. */
export function connection(
  database: Database,
  counter: StatementCounter | undefined,
  boardLockObserver: () => ((ms: number) => void) | undefined,
  reader?: Database,
): Db {
  const render = createStatementRenderer();
  const routesToReader = reader && rememberReadRoutes();
  let tail: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task).catch(unavailable);
    tail = run.catch(() => undefined);
    return run;
  };
  const control = (text: string) => {
    counter?.count();
    database.run(text);
  };
  const run = async (session: Database, text: string, values: readonly SqlValue[]) => {
    counter?.count();
    return session.query<Row, SQLQueryBindings[]>(text).all(...(values as SQLQueryBindings[]));
  };
  const inTransaction: Db = {
    render,
    query: (text, values) => run(database, text, values),
    transaction: () => Promise.reject(new Error("a board write does not nest")),
  };
  return {
    render,
    query: (text, values) =>
      reader && routesToReader?.(text)
        ? run(reader, text, values).catch(unavailable)
        : exclusive(() => run(database, text, values)),
    transaction: (fn) => {
      const observe = boardLockObserver();
      const started = observe ? performance.now() : 0;
      return exclusive(async () => {
        control("BEGIN IMMEDIATE");
        const wait = observe ? performance.now() - started : 0;
        const tx: Db = observe
          ? {
              ...inTransaction,
              measureBoardLock(work) {
                observe(wait);
                return work();
              },
            }
          : inTransaction;
        try {
          const result = await fn(tx);
          control("COMMIT");
          return result;
        } catch (error) {
          if (database.inTransaction) control("ROLLBACK");
          throw error;
        }
      });
    },
  };
}

/**
 * Local mode's store on SQLite: migrated on open, with the implicit organization `local` and board `main`. A
 * `counter`, when given, counts every statement the store sends from then on (tests and bench only).
 */
export function sqliteDriver(options: SqliteOptions, now: () => number = Date.now, counter?: StatementCounter): Store {
  const database = openDatabase(options, now);
  let reader: Database | undefined;
  try {
    if ("dir" in options) reader = openReader(database);
  } catch (error) {
    database.close();
    throw error;
  }
  const stopSnapshots =
    "dir" in options ? startSnapshots(database.filename, join(options.dir, "backups"), now, options) : undefined;
  let metrics: StoreMetrics | undefined;
  const db = withWebhookMetrics(
    connection(database, counter, () => metrics?.boardLock, reader),
    () => metrics,
  );
  const jobs = sqliteJobs(db, now);
  const blobs = sqliteBlobs("dir" in options ? options.dir : undefined);
  let closing: Promise<void> | undefined;
  async function close() {
    try {
      jobs.close();
      await stopSnapshots?.();
      database.run("PRAGMA optimize = 0x10002");
    } finally {
      reader?.close();
      database.close();
      await blobs.close();
    }
  }
  return {
    jobs,
    blobs,
    observeMetrics(observer) {
      metrics = observer;
    },
    ...createViews(
      db,
      sqliteDialect,
      sqliteBroadcaster(),
      { now, committed: jobs.committed, refresh: jobs.refresh },
      () => blobs,
      blobs.purgeOrg,
    ),
    close: () => (closing ??= close()),
  };
}
