import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { connection } from "../src/open.ts";

const read = "WITH input AS (SELECT 'UPDATE )' AS label) SELECT value FROM items, input";

test("WAL reads see committed data while the writer sees its pending change", async () => {
  const dir = mkdtempSync("openboard-wal-");
  try {
    const file = join(dir, "board.db");
    using writer = new Database(file);
    writer.run("PRAGMA journal_mode = WAL");
    writer.run("CREATE TABLE items (value INTEGER)");
    writer.run("INSERT INTO items VALUES (1)");
    using reader = new Database(file, { readonly: true });
    const db = connection(writer, undefined, () => undefined, reader);
    await db.transaction(async (tx) => {
      await tx.query("UPDATE items SET value = 2", []);
      const pending = db.query(read, []);
      expect(await tx.query(read, [])).toEqual([{ value: 2 }]);
      expect(await Promise.race([pending, Promise.resolve("blocked")])).toEqual([{ value: 1 }]);
    });
    expect(await db.query(read, [])).toEqual([{ value: 2 }]);
    await db.query("WITH input AS (SELECT 3 AS value) UPDATE items SET value = (SELECT value FROM input)", []);
    expect(await db.query(read, [])).toEqual([{ value: 3 }]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("in-memory reads wait for the transaction to finish on the single connection", async () => {
  using database = new Database(":memory:");
  database.run("CREATE TABLE items (value INTEGER)");
  database.run("INSERT INTO items VALUES (1)");
  const db = connection(database, undefined, () => undefined);
  let reading: ReturnType<typeof db.query> | undefined;
  await db.transaction(async (tx) => {
    await tx.query("UPDATE items SET value = 2", []);
    let completed = false;
    reading = db.query(read, []).then((rows) => {
      completed = true;
      return rows;
    });
    expect(await tx.query(read, [])).toEqual([{ value: 2 }]);
    expect(completed).toBe(false);
  });
  expect(await reading).toEqual([{ value: 2 }]);
});
