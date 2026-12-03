import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { createViews, localBroadcaster, migrations } from "@openboard/driver-sql";
import { testScope } from "@openboard/ports/testkit";
import { sqliteDialect } from "../src/dialect.ts";
import { migrate } from "../src/migrate.ts";
import { connection } from "../src/open.ts";

test("channel prefix ranges preserve Unicode ordering, cursors and the board head", async () => {
  using fixture = new Database(":memory:", { strict: true });
  migrate(fixture, migrations, 0);
  fixture.run("UPDATE boards SET head = 12 WHERE id = 1");
  const max = "\u{10ffff}";
  const insert = fixture.query("INSERT INTO channels (org_id, board_id, path, created_at) VALUES (1, 1, ?, 0)");
  for (const path of [
    "dev",
    "dev/web",
    "devops",
    "dew",
    `dev${max}`,
    `dev${max}/x`,
    "x\ud7ff",
    "x\ud7ff/a",
    "x\ue000",
    "x😀",
    max,
    `${max}/x`,
  ]) {
    insert.run(path);
  }
  const db = connection(fixture, undefined, () => undefined);
  const store = createViews(db, sqliteDialect, localBroadcaster(), { now: () => 0, committed() {} });
  const board = store.board(testScope({ orgId: 1, boardId: 1 }));
  const list = async (prefix: string, after?: string) => {
    const { channels, head } = await board.listChannels({ prefix, after, limit: 20 });
    expect(head).toBe(12);
    return channels.map(({ path }) => path);
  };

  expect(await list("dev", "dev")).toEqual(["dev/web", "devops", `dev${max}`, `dev${max}/x`]);
  expect(await list("dev", "dew")).toEqual([]);
  expect(await list(`dev${max}`)).toEqual([`dev${max}`, `dev${max}/x`]);
  expect(await list("x\ud7ff")).toEqual(["x\ud7ff", "x\ud7ff/a"]);
  expect(await list("x")).toEqual(["x\ud7ff", "x\ud7ff/a", "x\ue000", "x😀"]);
  expect(await list(max)).toEqual([max, `${max}/x`]);
});
