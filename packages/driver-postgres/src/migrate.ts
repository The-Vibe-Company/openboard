import { migrations, splitStatements } from "@openboard/driver-sql";
import type { SQL } from "bun";
import { backfillBoardProjection } from "./backfill-board-projection.ts";
import { buildIndex, concurrentIndexes } from "./concurrent-indexes.ts";

/**
 * The `pg_advisory_lock` key every migrator takes (docs/architecture.md "Migrations without downtime", D36):
 * the bytes of "openboar" read as a signed 64-bit integer, so no other application's key collides by accident.
 */
export const MIGRATION_LOCK = 0x6f70656e626f6172n;

/** How long one lock attempt waits before it retries in a new statement (see `lockFor`). */
const LOCK_ATTEMPT = "100ms";
const LOCK_RETRY_DELAY_MS = 25;
/** Upper bound on lock retries (~5 minutes including the delay). */
const MAX_LOCK_ATTEMPTS = 2_400;
const MAX_DDL_ATTEMPTS = 1_500;

async function applied(sql: SQL, version: number): Promise<boolean> {
  const rows = await sql`SELECT version FROM schema_migrations WHERE version = ${version}`;
  return rows.length > 0;
}

async function record(sql: SQL, version: number, now: number): Promise<void> {
  await sql`INSERT INTO schema_migrations (version, applied_at) VALUES (${version}, ${now})`;
}

/** Applies the shared Postgres DDL in order, preserving concurrent index builds (D55); returns the names applied. */
export async function migrate(sql: SQL, now: number, onApplied?: (name: string) => void): Promise<string[]> {
  const done: string[] = [];
  const latest = migrations.at(-1)?.version;
  await sql`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at BIGINT NOT NULL)`;
  for (const { version, name, sql: ddl } of migrations) {
    const indexes = concurrentIndexes(splitStatements(ddl));
    let ran = false;
    if (indexes) {
      if (await applied(sql, version)) continue;
      for (const index of indexes) {
        await buildIndex(sql, index);
      }
      await analyzeLatest(sql, version === latest);
      await record(sql, version, now);
      ran = true;
    } else if (name === "0067-backfill-message-search-terms" || name === "0070-backfill-task-root-projection") {
      if (await applied(sql, version)) continue;
      await backfillBoardProjection(sql, ddl, version === 67 ? "messages" : "tasks");
      await analyzeLatest(sql, version === latest);
      await record(sql, version, now);
      ran = true;
    } else {
      ran = await migrateTransaction(sql, version, ddl, now, version === latest);
    }
    if (ran) {
      done.push(name);
      onApplied?.(name);
    }
  }
  return done;
}

/** Refresh all statistics once per upgrade, including selective backfills in earlier migrations. */
async function analyzeLatest(sql: SQL, latest: boolean): Promise<void> {
  // Keep the last migration pending if ANALYZE fails so the next migrator retries the refresh.
  if (latest) await sql`ANALYZE`;
}

/** Keep queued migration locks from blocking traffic while a board replay holds a table. */
async function migrateTransaction(
  sql: SQL,
  version: number,
  ddl: string,
  now: number,
  latest: boolean,
): Promise<boolean> {
  const taskProjectionDdl = version === 68 || version === 69;
  for (let attempt = 1; ; attempt++) {
    try {
      return await sql.begin(async (tx) => {
        if (await applied(tx, version)) return false;
        if (taskProjectionDdl) await tx`SELECT set_config('lock_timeout', ${LOCK_ATTEMPT}, true)`;
        await tx.unsafe(ddl).simple();
        await analyzeLatest(tx, latest);
        await record(tx, version, now);
        return true;
      });
    } catch (error) {
      if (!taskProjectionDdl || (error as { errno?: unknown }).errno !== "55P03" || attempt >= MAX_DDL_ATTEMPTS) {
        throw error;
      }
      await sql`SELECT pg_sleep(0.1)`;
    }
  }
}

/**
 * Takes the migration lock on `session`. A waiting `pg_advisory_lock` statement holds a snapshot, which a
 * concurrent `CREATE INDEX CONCURRENTLY` in the holder's session waits out: a deadlock. Each attempt is therefore
 * bounded by `lock_timeout`, well under `deadlock_timeout`. Pause outside the database before retrying
 * so the index builder can advance without immediately meeting another waiting snapshot.
 */
async function lockFor(session: SQL, pause: (ms: number) => Promise<void>): Promise<void> {
  await session`SELECT set_config('lock_timeout', ${LOCK_ATTEMPT}, false)`;
  const reset = () => session`RESET lock_timeout`;
  try {
    for (let attempt = 0; attempt < MAX_LOCK_ATTEMPTS; attempt++) {
      try {
        await session`SELECT pg_advisory_lock(${MIGRATION_LOCK})`;
        break;
      } catch (error) {
        if ((error as { errno?: unknown }).errno !== "55P03") throw error;
        if (attempt + 1 === MAX_LOCK_ATTEMPTS) {
          throw new Error("Timed out waiting for the Postgres migration lock");
        }
        await pause(LOCK_RETRY_DELAY_MS);
      }
    }
  } catch (error) {
    await reset().catch(() => {});
    throw error;
  }
  await reset();
}

/**
 * Migrates once across every instance: holds the session-level advisory lock on one dedicated connection for the
 * whole run, the one session lock the failover rules allow (docs/architecture.md "Upgrade path to a failover
 * database"). A second migrator waits, then finds the schema current.
 */
export async function migrateLocked(
  sql: SQL,
  now: number,
  onApplied?: (name: string) => void,
  pause: (ms: number) => Promise<void> = Bun.sleep,
): Promise<string[]> {
  const session = await sql.reserve();
  const unlock = () => session`SELECT pg_advisory_unlock(${MIGRATION_LOCK})`;
  try {
    await lockFor(session, pause);
    let appliedNames: string[];
    try {
      appliedNames = await migrate(session, now, onApplied);
    } catch (error) {
      await unlock().catch(() => {});
      throw error;
    }
    await unlock();
    return appliedNames;
  } finally {
    await session.release();
  }
}
