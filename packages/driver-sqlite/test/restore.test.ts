import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { messages } from "@openboard/core";
import { migrations } from "@openboard/driver-sql";
import { fakeBucket, testOrgScope, testScope } from "@openboard/ports/testkit";
import { localSnapshot, restoreSqlite, sqliteDriver } from "../src/index.ts";
import { migrate } from "../src/migrate.ts";

const start = Date.UTC(2026, 0, 1);
const snapshot = "2026-01-01T00-00-00.000Z.sqlite";
const by = { actor: "ob:user:local-poster", principal: "ob:user:local-poster", profile: null };

test("upgrading a local board preserves legacy files and compacts them on request", async () => {
  const dir = await mkdtemp("openboard-legacy-");
  const bytes = new Uint8Array(4096);
  const sha256 = Bun.CryptoHasher.hash("sha256", bytes, "hex");
  const path = join(dir, "blobs/org/1/sha256", sha256);
  try {
    {
      using db = new Database(join(dir, "board.db"));
      db.run("PRAGMA journal_mode = WAL");
      db.run("PRAGMA synchronous = NORMAL");
      migrate(
        db,
        migrations.filter(({ version }) => version < 76),
        start,
      );
      db.run("UPDATE orgs SET attachment_bytes = ? WHERE id = 1", [bytes.length]);
      db.run(
        `INSERT INTO attachments (org_id, board_id, id, blob_key, sha256, name, type, size, uploader, at)
        VALUES (1, 1, 'legacy', ?, ?, 'legacy.txt', 'text/plain', ?, ?, ?)`,
        ["org/1/sha256/" + sha256, sha256, bytes.length, by.actor, start],
      );
      await Bun.write(path, bytes);
    }
    const store = sqliteDriver({ dir }, () => start);
    try {
      const read = async () => new Response(await store.blobs.get({ orgId: 1, sha256 })).bytes();
      expect(await read()).toEqual(bytes);
      const platform = store.platform();
      const action = await platform.writeOperatorAction(
        "local",
        "ob:operator:test",
        () => start,
        async (org) => ({
          result: await org.enableBlobCompression(),
          event: { type: "ob.operator.compression_enabled", payload: { reason: "upgrade" } },
        }),
      );
      if (!action) throw new Error("Missing local organization");
      const result = await action.result();
      expect(result.compressed).toBe(1);
      expect(await Bun.file(path).exists()).toBe(false);
      const size = Bun.file(path + ".zst").size;
      expect(size).toBe(bytes.length - result.savedBytes);
      expect((await platform.showOperatorOrg("local"))?.attachmentBytes).toBe(size);
      expect(await read()).toEqual(bytes);
    } finally {
      await store.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function rows(dir: string) {
  using db = new Database(join(dir, "board.db"), { readonly: true });
  return JSON.stringify([
    db.query("SELECT * FROM events ORDER BY id").all(),
    db.query("SELECT * FROM actors ORDER BY id").all(),
    db.query("SELECT * FROM channels ORDER BY path").all(),
    db.query("SELECT * FROM messages ORDER BY id").all(),
    db.query("SELECT * FROM attachments ORDER BY id").all(),
    db.query("SELECT * FROM terms ORDER BY message, term, value").all(),
    db.query("SELECT head, stored_bytes, daily_event_day, daily_event_tally FROM boards ORDER BY id").all(),
    db.query("SELECT attachment_bytes FROM orgs ORDER BY id").all(),
  ]);
}

async function ship(dir: string, bytes: Uint8Array) {
  const original = join(dir, "original");
  let at = start;
  const driver = sqliteDriver({ dir: original }, () => at);
  const { bucket } = fakeBucket();
  const attachment = {
    id: "att_00000000-0000-4000-8000-000000000001",
    name: "sample.txt",
    type: "text/plain",
    size: bytes.length,
  };
  const sha256 = Bun.CryptoHasher.hash("sha256", bytes, "hex");
  const parts: { events: readonly object[]; through: number }[] = [];
  try {
    const keys = await driver.platform().findBoard("local", "main");
    if (!keys) throw new Error("Missing board");
    const scope = testScope(keys);
    const board = driver.board(scope);
    at++;
    await board.uploadAttachment(attachment, sha256, "ob:user:local-uploader", bytes, at);
    for (const text of ["first", "second", "third"]) {
      at++;
      await board.write(async (writer) => {
        const { events } = messages.decidePost(
          { head: writer.head },
          { channel: "dev", text },
          { by, now: at, attachments: [attachment] },
        );
        await writer.append(events);
      });
      await driver.org(testOrgScope(keys.orgId)).shipLogs(
        async (segment) => {
          parts.push({ events: segment.events, through: segment.last });
        },
        () => false,
        () => at,
        async (record, deadline) => {
          await bucket.put("metadata", new TextEncoder().encode(JSON.stringify(record)), deadline);
          const stream = await driver.blobs.get({ orgId: keys.orgId, sha256 });
          if (!stream) throw new Error("Missing file");
          await bucket.put(record.sha256, await new Response(stream).bytes(), deadline);
        },
      );
    }
  } finally {
    await driver.close();
  }
  return { original, bucket, parts };
}

test("shipped events and fold rows match byte for byte, including a post-snapshot attachment from a different uploader", () =>
  checkRestore(Uint8Array.of(1, 2, 3), false));
test("restoring a compressed attachment to an existing directory preserves bytes and charges", () =>
  checkRestore(new Uint8Array(4096), true));

async function checkRestore(bytes: Uint8Array, existing: boolean) {
  const dir = await mkdtemp("openboard-restore-rows-");
  try {
    const { original, bucket, parts } = await ship(dir, bytes);
    const restored = join(dir, "restored");
    if (existing) await mkdir(restored);
    const replayed = await restoreSqlite(restored, {
      ...localSnapshot(join(original, "backups", snapshot)),
      async *events() {
        yield* parts;
      },
      async attachment() {
        return (await new Response(await bucket.read("metadata")).json()) as { sha256: string };
      },
      blob: (hash) => bucket.read(hash),
    });
    expect(replayed).toBe(3);
    expect(rows(restored)).toBe(rows(original));
    const store = sqliteDriver({ dir: restored }, () => start);
    try {
      const sha256 = Bun.CryptoHasher.hash("sha256", bytes, "hex");
      const stream = await store.blobs.get({ orgId: 1, sha256 });
      expect(await new Response(stream).bytes()).toEqual(bytes);
    } finally {
      await store.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
