import { afterAll, beforeAll, expect, test } from "bun:test";
import { SQL } from "bun";
import { createTestDatabases, postgresDriver } from "../src/index.ts";
import { postgresTestUrl } from "./support/env.ts";

const url = postgresTestUrl();
if (url) {
  let databases: Awaited<ReturnType<typeof createTestDatabases>>;
  beforeAll(async () => {
    databases = await createTestDatabases(url);
  });
  afterAll(() => databases?.close());

  test("pages same-timestamp renewals and honors the committed shipping watermark and board scope", async () => {
    const database = await databases.create();
    try {
      await using sql = new SQL(database.url);
      const store = await postgresDriver({ url: database.url });
      try {
        const platform = store.platform();
        const keys = await platform.findBoard("local", "main");
        if (!keys) throw new Error("missing local board");
        const { orgId, boardId } = keys;
        const [other] = await sql`INSERT INTO boards (org_id, slug, name, created_at)
          VALUES (${orgId}, 'other', 'Other', 0) RETURNING id`;
        await sql`INSERT INTO events (org_id, board_id, id, type, at, thread, message, visibility, payload)
          SELECT ${orgId}, ${boardId}, n, 'task.renewed', 10, 1, 1, 0, '{}'
          FROM generate_series(2, 1003) AS n`;
        await sql`INSERT INTO events (org_id, board_id, id, type, at, thread, message, visibility, payload)
          VALUES (${orgId}, ${boardId}, 1004, 'task.renewed', 10, 1, 1, 2, '{}'),
                 (${orgId}, ${boardId}, 1005, 'task.renewed', 20, 2, 2, 0, '{}'),
                 (${orgId}, ${boardId}, 1006, 'task.renewed', 20, 2, 2, 0, '{}'),
                 (${orgId}, ${other?.id}, 1007, 'task.renewed', 10, 1, 1, 0, '{}')`;
        await sql`INSERT INTO usage_daily (org_id, day, events, bytes_stored, deliveries, active_agents)
          VALUES (${orgId}, 0, 1007, 0, 0, 0)`;
        await sql`INSERT INTO shipping (org_id, board_id, shipped, pending, upload_until)
          VALUES (${orgId}, ${boardId}, 1000, 1006, 0)`;

        const first = await platform.compactTaskRenewals(keys, 20, true);
        expect(first).toEqual({ deleted: 999, next: { at: 10, id: 1001 } });
        expect(await platform.compactTaskRenewals(keys, 20, true, first.next)).toEqual({ deleted: 0, next: undefined });
        await sql`UPDATE shipping SET shipped = pending WHERE org_id = ${orgId} AND board_id = ${boardId}`;
        expect((await platform.compactTaskRenewals(keys, 20, true)).deleted).toBe(2);
        expect(await sql`SELECT id::integer AS id FROM events WHERE type = 'task.renewed' ORDER BY id`).toEqual([
          { id: 1003 },
          { id: 1004 },
          { id: 1005 },
          { id: 1006 },
          { id: 1007 },
        ]);
      } finally {
        await store.close();
      }
    } finally {
      await database.drop();
    }
  });
}
