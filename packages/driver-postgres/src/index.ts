import { createViews, type Db, migrations, postgresText, statements, withWebhookMetrics } from "@openboard/driver-sql";
import type { Store, StoreMetrics } from "@openboard/ports";
import { SQL } from "bun";
import { postgresBlobs } from "./blobs.ts";
import { postgresBroadcaster } from "./broadcaster.ts";
import type { StatementCounter } from "./counters.ts";
import { postgresDump } from "./dump.ts";
import { postgresJobs } from "./jobs.ts";
import { migrateLocked } from "./migrate.ts";
import type { ObjectConfig } from "./objects.ts";
import { connection, openPool, type PoolOptions } from "./pool.ts";

export { type StatementCounter, statementCounter } from "./counters.ts";
export { createTestDatabases, interruptTestWrites, removeLatestTestMigration } from "./database.ts";
/** `openboard migrate`: applies pending migrations under the migration lock; returns the names applied, in order. */
export async function migratePostgres(
  options: { readonly url: string },
  now: () => number = Date.now,
  onApplied?: (name: string) => void,
): Promise<string[]> {
  const sql = new SQL(options.url, { max: 1 });
  try {
    return await migrateLocked(sql, now(), onApplied);
  } finally {
    await sql.close({ timeout: 3 });
  }
}

async function currentSchema(db: Db): Promise<boolean> {
  const statement = statements.schemaVersion;
  if (!statement) throw new Error("Missing schema version query");
  try {
    const [row] = await db.query(statement, []);
    return typeof row?.version === "number" && row.version >= (migrations.at(-1)?.version ?? 0);
  } catch (error) {
    // On a fresh database the migration table does not exist yet.
    if ((error as { errno?: unknown }).errno === "42P01") return false;
    throw error;
  }
}

/**
 * Hosted mode's store, migrated under the migration lock before the server accepts requests. Migrations run on their
 * own client, outside the request timeouts, so a long index build is not cut off at 5 s. A `counter`, when given,
 * counts every statement the store sends from then on, migrations excluded (tests and bench only).
 */
export async function postgresDriver(
  options: { readonly url: string; readonly pool?: PoolOptions; readonly objects?: ObjectConfig },
  now: () => number = Date.now,
  counter?: StatementCounter,
): Promise<Store> {
  const sql = openPool(options.url, options.pool);
  try {
    if (!(await currentSchema(connection(sql)))) await migratePostgres(options, now);
    let metrics: StoreMetrics | undefined;
    const db = withWebhookMetrics(
      connection(sql, counter, () => metrics?.boardLock),
      () => metrics,
    );
    const broadcaster = await postgresBroadcaster(sql, db);
    const jobs = postgresJobs(sql, db, now);
    const blobs = (tx: Db) => postgresBlobs(tx, options.objects, now);
    let closing: Promise<void> | undefined;
    return {
      observeMetrics(observer) {
        metrics = observer;
      },
      blobs: blobs(db),
      jobs,
      dumpIfMissing: postgresDump(options.url),
      ...createViews(db, postgresText, broadcaster, { now, committed() {} }, blobs),
      close() {
        closing ??= closePool(sql, jobs, broadcaster);
        return closing;
      },
    };
  } catch (error) {
    await sql.close({ timeout: 3 });
    throw error;
  }
}

async function closePool(sql: SQL, jobs: { close(): Promise<void> }, broadcaster: { close(): Promise<void> }) {
  const timeout = Promise.withResolvers<void>();
  // Leave time for the pool even when the LISTEN socket cannot acknowledge UNLISTEN.
  const timer = setTimeout(timeout.resolve, 1_500);
  try {
    await Promise.race([closeListeners(jobs, broadcaster), timeout.promise]);
  } finally {
    clearTimeout(timer);
    await sql.close({ timeout: 3 });
  }
}

async function closeListeners(jobs: { close(): Promise<void> }, broadcaster: { close(): Promise<void> }) {
  // Bun shares the LISTEN socket and closes it when the last subscription is removed.
  // Let the jobs UNLISTEN complete before removing that final subscription.
  try {
    await jobs.close();
  } finally {
    await broadcaster.close();
  }
}

export { restorePostgres } from "./restore.ts";
