import { createViews, postgresText, withWebhookMetrics } from "@openboard/driver-sql";
import type { Store, StoreMetrics } from "@openboard/ports";
import { SQL } from "bun";
import { postgresBlobs } from "./blobs.ts";
import { postgresBroadcaster } from "./broadcaster.ts";
import type { StatementCounter } from "./counters.ts";
import { postgresDump } from "./dump.ts";
import { postgresJobs } from "./jobs.ts";
import { migrateLocked } from "./migrate.ts";
import { connection, openPool, type PoolOptions } from "./pool.ts";

export { type StatementCounter, statementCounter } from "./counters.ts";
export { createTestDatabases, interruptTestWrites, removeLatestTestMigration } from "./database.ts";
/** `openboard migrate`: applies pending migrations under the migration lock; returns the names applied, in order. */
export async function migratePostgres(
  options: { readonly url: string },
  now: () => number = Date.now,
  onApplied?: (name: string) => void,
): Promise<string[]> {
  const sql = new SQL(options.url);
  try {
    return await migrateLocked(sql, now(), onApplied);
  } finally {
    await sql.close();
  }
}

/**
 * Hosted mode's store, migrated under the migration lock before the server accepts requests. Migrations run on their
 * own client, outside the request timeouts, so a long index build is not cut off at 5 s. A `counter`, when given,
 * counts every statement the store sends from then on, migrations excluded (tests and bench only).
 */
export async function postgresDriver(
  options: { readonly url: string; readonly pool?: PoolOptions },
  now: () => number = Date.now,
  counter?: StatementCounter,
): Promise<Store> {
  await migratePostgres(options, now);
  const sql = openPool(options.url, options.pool);
  try {
    let metrics: StoreMetrics | undefined;
    const db = withWebhookMetrics(
      connection(sql, counter, () => metrics?.boardLock),
      () => metrics,
    );
    const broadcaster = await postgresBroadcaster(sql, db);
    return {
      observeMetrics(observer) {
        metrics = observer;
      },
      blobs: postgresBlobs(db),
      jobs: postgresJobs(sql, db, now),
      dumpIfMissing: postgresDump(options.url),
      ...createViews(db, postgresText, broadcaster, { now, committed() {} }, postgresBlobs),
      async close() {
        try {
          await broadcaster.close();
        } finally {
          await sql.close();
        }
      },
    };
  } catch (error) {
    await sql.close();
    throw error;
  }
}

export { restorePostgres } from "./restore.ts";
