import { afterAll, beforeAll, expect, test } from "bun:test";
import type { BoardError } from "@openboard/contract";
import { boards, messages, orgs } from "@openboard/core";
import {
  ATTACHMENT_RETENTION_JOB,
  BLOB_GC_JOB,
  type BoardKeys,
  type Bucket,
  JOB_LEASE_MS,
  OBJECT_GC_JOB,
  type Store,
} from "@openboard/ports";
import { fakeBucket, testOrgScope, testScope } from "@openboard/ports/testkit";
import { SQL } from "bun";
import { postgresPurgeFixture } from "../src/catalog.ts";
import { dumpEnvironment } from "../src/dump.ts";
import { createTestDatabases, postgresDriver, restorePostgres } from "../src/index.ts";
import { postgresTestUrl } from "./support/env.ts";

const at = 1_700_000_000_000;
const deps = {
  now: () => at,
  newId: (): string => {
    throw new Error("Unexpected S3 write");
  },
};
const attachment = {
  id: "att_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  name: "fixture.txt",
  type: "text/plain",
  size: 4096,
};
const slugOf = ["alpha", "bravo"] as const;

async function seed(store: Store, slug: string) {
  const platform = store.platform();
  const personId = `u_${slug}`;
  const by = `ob:user:${personId}`;
  await platform.signIn({
    identity: { provider: "github", subject: slug, login: slug, name: slug, email: null, avatar: null },
    admitNew: true,
    newPersonId: personId,
    session: {
      idHash: new Bun.CryptoHasher("sha256").update(slug).digest("hex"),
      csrf: "fixture",
      expiresAt: at + 60_000,
    },
    now: at,
  });
  await platform.createOrg({ ...orgs.decideCreate({ name: slug, slug }, { by, now: at }), personId, now: at });
  const keys = await platform.findBoard(slug, "main");
  if (!keys) throw new Error("missing fixture board");
  await store
    .org(testOrgScope(keys.orgId))
    .createBoard(boards.decideCreateBoard({ slug: "empty", name: "Empty" }, { by, now: at }), personId);
  if (slug === "alpha") {
    const bytes = new Uint8Array(attachment.size).fill(97);
    const sha256 = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
    await store.board(testScope(keys)).uploadAttachment(attachment, sha256, by, bytes, at);
  }
  return keys;
}

function post(store: Store, keys: BoardKeys, text: string, withAttachment = false) {
  const attachmentList = withAttachment ? [attachment] : [];
  return store.board(testScope(keys)).write(async (writer) => {
    const event = messages.decidePost(
      { head: writer.head },
      { channel: "dev", text },
      {
        by: { actor: "ob:user:fixture", principal: "ob:user:fixture", profile: null },
        now: at,
        attachments: attachmentList,
      },
    );
    await writer.append(event.events);
  });
}

function ship(store: Store, orgId: number, bucket: Bucket, bound = true) {
  const prefix = `org/${orgId}/`;
  const json = (value: object) => new TextEncoder().encode(JSON.stringify(value));
  return store.org(testOrgScope(orgId)).shipLogs(
    ({ boardId, events, first, last, deadline }) =>
      bucket.put(
        `${prefix}${boardId ? `board/${boardId}` : "log"}/${first}-${last}.ndjson.gz`,
        Bun.gzipSync(
          events
            .map((event) => `${JSON.stringify(bound ? { ...event, org_id: orgId, board_id: boardId ?? 0 } : event)}\n`)
            .join(""),
        ),
        deadline,
      ),
    () => false,
    () => at,
    async ({ boardId, id, sha256, uploader, at, gcEnqueued, shippedAt }, deadline) => {
      const blob = await store.blobs.get({ orgId, sha256 });
      if (!blob) throw new Error("missing fixture blob");
      await bucket.put(`${prefix}blobs/sha256/${sha256}`, await new Response(blob).bytes(), deadline);
      await bucket.put(
        `${prefix}attachments/${boardId}/${id}.json`,
        json({ sha256, uploader, at, gcEnqueued, shippedAt }),
        deadline,
      );
    },
    (revision, manifest, deadline) => bucket.put(`${prefix}boards/${revision}.json`, json(manifest), deadline),
  );
}

async function digest(url: string, keys: BoardKeys, filtered: boolean) {
  const { rows } = await postgresPurgeFixture(async () => url).tenantRows(keys);
  const operational = ["jobs", "shipping", "tenant_rate_counters", "usage_daily"];
  const contents = Object.entries(rows)
    .filter(([name]) => !filtered || !operational.includes(name))
    .map(([name, values]) => [name, values.map((row) => JSON.stringify(row)).sort()]);
  return new Bun.CryptoHasher("sha256").update(JSON.stringify(contents)).digest("hex");
}

async function loseOrgData(url: string, orgId: number) {
  await using sql = new SQL(url);
  const tables = await sql<{ table_name: string }[]>`
    SELECT table_name FROM information_schema.columns WHERE table_schema = current_schema() AND column_name = 'org_id'
  `;
  await sql.begin(async (tx) => {
    for (const { table_name } of tables) await tx`DELETE FROM ${tx(table_name)} WHERE org_id = ${orgId}`;
    // The organization row survives, including its previous attachment charge.
  });
}

async function checkRestoreFences(url: string, keys: BoardKeys, bucket: Bucket) {
  await using sql = new SQL(url);
  const restore = () => restorePostgres(url, bucket, { org: "alpha" }, () => {}, deps);
  await sql`UPDATE orgs SET purged_at = ${at} WHERE id = ${keys.orgId}`;
  await expect(restore()).rejects.toMatchObject({
    code: "invalid_request",
    message: "Organization alpha was hard-purged",
  });
  await sql`UPDATE orgs SET purged_at = NULL WHERE id = ${keys.orgId}`;
  await sql`INSERT INTO task_needs (board_id, task, needs) VALUES (${keys.boardId}, 1, 2)`;
  await expect(restore()).rejects.toMatchObject({
    code: "invalid_request",
    message: "Organization alpha still holds legacy board rows",
  });
  await sql`DELETE FROM task_needs WHERE board_id = ${keys.boardId}`;
}

async function restoreDump(store: Store, bucket: Bucket, targetUrl: string) {
  const key = "dumps/2023-11-14.dump";
  expect(await store.dumpIfMissing?.(bucket, key, new AbortController().signal)).toBe(true);
  const archive = await bucket.read(key);
  if (!archive) throw new Error("missing dump fixture");
  await using target = new SQL(targetUrl);
  const child = Bun.spawn(
    ["pg_restore", "--clean", "--if-exists", "--exit-on-error", "--dbname", target.options.database ?? ""],
    {
      env: await dumpEnvironment(targetUrl, target.options),
      stdin: archive,
      stderr: "pipe",
    },
  );
  const errors = await new Response(child.stderr).text();
  if (await child.exited) throw new Error(errors);
}

async function enable(store: Store) {
  const action = await store.platform().writeOperatorAction(
    "alpha",
    "ob:operator:test",
    () => at,
    async (org) => ({
      result: await org.enableBlobCompression(),
      event: { type: "ob.operator.compression_enabled", payload: { reason: "all readers upgraded" } },
    }),
  );
  if (!action) throw new Error("missing fixture organization");
  return action.result();
}

const day = 86_400_000;
function objectConfig(bucket: Bucket) {
  let serial = 0;
  return { bucket, newId: () => `aaaaaaaa-aaaa-4aaa-8aaa-${String(++serial).padStart(12, "0")}` };
}

async function offload(store: Store) {
  const action = await store.platform().writeOperatorAction(
    "alpha",
    "ob:operator:test",
    () => at,
    async (org) => ({
      result: await org.enableObjectStorage(),
      event: { type: "ob.operator.object_storage_enabled", payload: { reason: "use private storage" } },
    }),
  );
  if (!action) throw new Error("Missing test organization");
  return action.result();
}

async function collect(store: Store, kind: string, claimedAt: number) {
  const lease = { instanceId: "test", claimedAt };
  const { job } = await store.jobs.claim([kind], lease);
  if (!job) return null;
  const board = store.board(testScope(job));
  return kind === OBJECT_GC_JOB ? board.collectObject(job.id, lease) : board.collectAttachment(job.id, lease, true);
}

async function retain(store: Store) {
  await store.platform().writeOperatorAction(
    "alpha",
    "ob:operator:test",
    () => at,
    async (org) => ({
      result: await org.setAttachmentRetention(30),
      event: { type: "ob.operator.retention_changed", payload: { reason: "rolling window", days: 30 } },
    }),
  );
}

const url = postgresTestUrl();
if (url) {
  let databases: Awaited<ReturnType<typeof createTestDatabases>>;
  beforeAll(async () => {
    databases = await createTestDatabases(url, () => at);
  });
  afterAll(() => databases?.close());

  test("recovery recreates surviving S3 files from verified backups without restoring bytea", async () => {
    const [source, target] = await Promise.all([databases.create(), databases.create()]);
    const { bucket, objects } = fakeBucket();
    const config = objectConfig(bucket);
    const store = await postgresDriver({ url: source.url, objects: config }, deps.now);
    const restored = await postgresDriver({ url: target.url, objects: config }, deps.now);
    try {
      const keys = await seed(store, "alpha");
      await post(store, keys, "original", true);
      await enable(store);
      const { bytes } = await offload(store);
      await ship(store, keys.orgId, bucket);
      await bucket.deletePrefix(`org/${keys.orgId}/live/`);
      const data = new Uint8Array(attachment.size).fill(97);
      const key = { orgId: keys.orgId, sha256: Bun.CryptoHasher.hash("sha256", data, "hex") };
      expect(await new Response(await store.blobs.get(key)).bytes()).toEqual(data);
      await restorePostgres(target.url, bucket, { afterDump: true }, () => {}, { now: deps.now, newId: config.newId });
      expect((await restored.platform().showOperatorOrg("alpha"))?.attachmentBytes).toBe(bytes);
      await using sql = new SQL(target.url);
      const [row] = await sql`SELECT octet_length(data) AS inline,object_id FROM blobs WHERE org_id=${keys.orgId}`;
      expect(row.inline).toBe(0);
      expect(objects.get(`org/${keys.orgId}/live/${row.object_id}`)?.length).toBe(bytes);
      expect(await new Response(await restored.blobs.get(key)).bytes()).toEqual(data);
    } finally {
      await Promise.all([store.close(), restored.close()]);
      await Promise.all([source.drop(), target.drop()]);
    }
  });

  test("S3 verifies the compressed copy before switching, resumes safely and cleans up interrupted attempts", async () => {
    const db = await databases.create();
    const { bucket, objects } = fakeBucket();
    let corrupt = true;
    const config = objectConfig({
      ...bucket,
      async read(key) {
        if (corrupt) return new Blob(["wrong"]).stream();
        return bucket.read(key);
      },
    });
    const store = await postgresDriver({ url: db.url, objects: config }, () => at);
    const sibling = await postgresDriver({ url: db.url, objects: config }, () => at);
    try {
      const { orgId } = await seed(store, "alpha");
      const bytes = new Uint8Array(attachment.size).fill(97);
      const key = { orgId, sha256: Bun.CryptoHasher.hash("sha256", bytes, "hex") };
      await expect(offload(store)).rejects.toMatchObject({ code: "invalid_request" });
      const packed = await enable(store);
      await expect(offload(store)).rejects.toMatchObject({ code: "unavailable" });
      expect(await new Response(await sibling.blobs.get(key)).bytes()).toEqual(bytes);
      corrupt = false;
      const [a, b] = await Promise.all([offload(store), offload(sibling)]);
      expect(a.moved + b.moved).toBe(1);
      expect(a.bytes + b.bytes).toBe(bytes.length - packed.savedBytes);
      expect(await offload(store)).toEqual({ moved: 0, bytes: 0 });
      expect(await collect(store, OBJECT_GC_JOB, at + day)).toBe(true);
      while (await collect(store, OBJECT_GC_JOB, at + day)) {}
      expect(objects.size).toBe(1);
      expect(await new Response(await sibling.blobs.get(key)).bytes()).toEqual(bytes);
      await using sql = new SQL(db.url);
      const [state] = await sql`SELECT octet_length(data) AS inline,object_id FROM blobs WHERE org_id=${orgId}`;
      expect(state.inline).toBe(0);
      expect(objects.get(`org/${orgId}/live/${state.object_id}`)?.length).toBe(a.bytes + b.bytes);
      corrupt = true;
      await expect(store.blobs.get(key)).rejects.toMatchObject({ code: "unavailable" });
    } finally {
      await Promise.all([store.close(), sibling.close()]);
      await db.drop();
    }
  });

  test("new small and large files bypass bytea, deduplicate across boards and preserve the other tenant", async () => {
    const db = await databases.create();
    const { bucket, objects } = fakeBucket();
    const store = await postgresDriver({ url: db.url, objects: objectConfig(bucket) }, () => at);
    try {
      const a = await seed(store, "alpha");
      const b = await seed(store, "bravo");
      const other = await store.platform().findBoard("alpha", "empty");
      if (!other) throw new Error("Missing second board");
      await enable(store);
      await offload(store);
      for (const [size, tail] of [
        [3, "a"],
        [2048, "b"],
      ] as const) {
        const bytes = new Uint8Array(size).fill(66);
        const sha256 = Bun.CryptoHasher.hash("sha256", bytes, "hex");
        const file = { ...attachment, id: `att_bbbbbbbb-bbbb-4bbb-8bbb-${tail.repeat(12)}`, size };
        for (const keys of [a, other, b])
          await store.board(testScope(keys)).uploadAttachment(file, sha256, "ob:user:test", bytes, at);
        for (const { orgId } of [a, b])
          expect(await new Response(await store.blobs.get({ orgId, sha256 })).bytes()).toEqual(bytes);
      }
      expect(objects.size).toBe(3);
      await using sql = new SQL(db.url);
      const sizes = await sql<
        { org_id: number; bytes: string }[]
      >`SELECT org_id, SUM(octet_length(data)) AS bytes FROM blobs GROUP BY org_id ORDER BY org_id`;
      expect(sizes.map((r) => Number(r.bytes))).toEqual([0, 2051]);
      expect((await store.platform().showOperatorOrg("bravo"))?.blobStorage).toBe("postgres");
      expect(await collect(store, OBJECT_GC_JOB, at + day)).toBeNull();
    } finally {
      await store.close();
      await db.drop();
    }
  });

  test("age collection is replayable and a delayed S3 delete cannot touch a new upload of the same hash", async () => {
    const [source, target] = await Promise.all([databases.create(), databases.create()]);
    const { bucket, objects } = fakeBucket();
    let fail = true;
    const config = objectConfig({
      ...bucket,
      async delete(key) {
        if (fail) throw new Error("offline");
        await bucket.delete(key);
      },
    });
    const store = await postgresDriver({ url: source.url, objects: config }, () => at);
    const restored = await postgresDriver({ url: target.url, objects: config }, () => at);
    try {
      const keys = await seed(store, "alpha");
      await post(store, keys, "original", true);
      await enable(store);
      await offload(store);
      await retain(store);
      await ship(store, keys.orgId, bucket);
      const expired = at + 30 * day;
      expect(await collect(store, ATTACHMENT_RETENTION_JOB, expired)).toBe(true);
      const bytes = new Uint8Array(attachment.size).fill(97);
      const sha256 = Bun.CryptoHasher.hash("sha256", bytes, "hex");
      const key = { orgId: keys.orgId, sha256 };
      expect(await store.blobs.get(key)).toBeNull();
      await ship(store, keys.orgId, bucket);
      await restorePostgres(target.url, bucket, { afterDump: true }, () => {}, {
        now: () => expired,
        newId: deps.newId,
      });
      expect(await restored.platform().showOperatorOrg("alpha")).toMatchObject({
        attachmentRetentionDays: 30,
        attachmentBytes: 0,
        blobStorage: "s3",
      });
      expect(await restored.blobs.get(key)).toBeNull();
      expect(await restored.board(testScope(keys)).attachments([attachment.id])).toEqual([]);
      await expect(collect(store, OBJECT_GC_JOB, expired)).rejects.toMatchObject({ code: "unavailable" });
      const next = { ...attachment, id: "att_bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" };
      await store.board(testScope(keys)).uploadAttachment(next, sha256, "ob:user:fixture", bytes, expired);
      fail = false;
      expect(await collect(store, OBJECT_GC_JOB, expired + JOB_LEASE_MS)).toBe(true);
      expect(await new Response(await store.blobs.get(key)).bytes()).toEqual(bytes);
      while ((await collect(store, BLOB_GC_JOB, expired + day)) !== null) {}
      expect(await collect(store, OBJECT_GC_JOB, expired + day)).toBe(true);
      expect([...objects.keys()].filter((k) => k.includes("/live/"))).toHaveLength(0);
      expect(objects.has(`org/${keys.orgId}/blobs/sha256/${sha256}`)).toBe(true);
    } finally {
      await Promise.all([store.close(), restored.close()]);
      await Promise.all([source.drop(), target.drop()]);
    }
  });

  test("racing operators repack a legacy hash shared across boards once and leave another tenant's copy alone", async () => {
    const db = await databases.create();
    const store = await postgresDriver({ url: db.url }, () => at);
    const sibling = await postgresDriver({ url: db.url }, () => at);
    try {
      const a = await seed(store, "alpha");
      const b = await seed(store, "bravo");
      const other = await store.platform().findBoard("alpha", "empty");
      if (!other) throw new Error("missing other board");
      const bytes = new Uint8Array(attachment.size).fill(97);
      const sha256 = Bun.CryptoHasher.hash("sha256", bytes, "hex");
      for (const keys of [b, other])
        await store.board(testScope(keys)).uploadAttachment(attachment, sha256, "ob:user:fixture", bytes, at);
      const show = (slug: string) => store.platform().showOperatorOrg(slug);
      expect(await show("alpha")).toMatchObject({ attachmentBytes: bytes.length, blobCompression: null });
      const [x, y] = await Promise.all([enable(store), enable(sibling)]);
      expect(x.compressed + y.compressed).toBe(1);
      const charge = bytes.length - x.savedBytes - y.savedBytes;
      expect(charge).toBeGreaterThan(0);
      expect(charge).toBeLessThan(bytes.length);
      expect(await show("alpha")).toMatchObject({ attachmentBytes: charge, blobCompression: "zstd" });
      expect(await show("bravo")).toMatchObject({ attachmentBytes: bytes.length, blobCompression: null });
      expect(await enable(store)).toEqual({ compressed: 0, savedBytes: 0 });
      for (const { orgId } of [a, b])
        expect(await new Response(await sibling.blobs.get({ orgId, sha256 })).bytes()).toEqual(bytes);
    } finally {
      await Promise.all([store.close(), sibling.close()]);
      await db.drop();
    }
  });

  test("replaying a backup restores compressed bytes, activation and the audited quota override", async () => {
    const [source, target] = await Promise.all([databases.create(), databases.create()]);
    const store = await postgresDriver({ url: source.url }, () => at);
    const restored = await postgresDriver({ url: target.url }, () => at);
    const { bucket } = fakeBucket();
    try {
      const keys = await seed(store, "alpha");
      await post(store, keys, "Alpha", true);
      expect((await enable(store)).compressed).toBe(1);
      await store.platform().writeOperatorAction(
        "alpha",
        "ob:operator:test",
        () => at,
        async (org) => {
          const limit = 3_000_000_000;
          await org.setQuotas({ storedBytes: limit });
          return {
            result: true,
            event: {
              type: "ob.operator.quota_changed",
              payload: { quota: "storedBytes", previousLimit: 1_000_000_000, limit, reason: "increase capacity" },
            },
          };
        },
      );
      await ship(store, keys.orgId, bucket);
      // The recovery point predates the expand-only migration.
      await using sql = new SQL(target.url);
      await sql`ALTER TABLE blobs DROP COLUMN encoding`;
      await sql`ALTER TABLE attachments DROP COLUMN stored_size`;
      await sql`ALTER TABLE orgs DROP COLUMN blob_compression`;
      await sql`DELETE FROM schema_migrations WHERE version = 76`;
      await restorePostgres(target.url, bucket, { afterDump: true }, () => {}, deps);
      const before = await store.platform().showOperatorOrg("alpha");
      expect(await restored.platform().showOperatorOrg("alpha")).toMatchObject({
        attachmentBytes: before?.attachmentBytes,
        storedBytes: before?.storedBytes,
        overrides: { storedBytes: 3_000_000_000 },
        blobCompression: "zstd",
      });
      const bytes = new Uint8Array(attachment.size).fill(97);
      const sha256 = Bun.CryptoHasher.hash("sha256", bytes, "hex");
      expect(await new Response(await restored.blobs.get({ orgId: keys.orgId, sha256 })).bytes()).toEqual(bytes);
    } finally {
      await Promise.all([store.close(), restored.close()]);
      await Promise.all([source.drop(), target.drop()]);
    }
  });

  test("restore --org reconstructs tenant rows and empty boards without changing another organization", async () => {
    const db = await databases.create();
    const store = await postgresDriver({ url: db.url }, () => at);
    const { bucket, objects } = fakeBucket();
    try {
      const a = await seed(store, "alpha");
      const b = await seed(store, "bravo");
      await post(store, a, "Alpha", true);
      await post(store, b, "Bravo");
      await ship(store, a.orgId, bucket);
      await ship(store, b.orgId, bucket);
      const expected = await digest(db.url, a, true);
      const other = await digest(db.url, b, false);
      const report = (slug: string, count: number) => reports.push(`${slug}: ${count}`);
      const reports: string[] = [];

      await expect(restorePostgres(db.url, bucket, { org: "alpha" }, report, deps)).rejects.toMatchObject({
        code: "invalid_request",
        message: "Organization alpha still holds rows",
      } satisfies Partial<BoardError>);
      expect(await digest(db.url, a, true)).toBe(expected);
      expect(await digest(db.url, b, false)).toBe(other);

      await loseOrgData(db.url, a.orgId);
      await checkRestoreFences(db.url, a, bucket);
      const path = `org/${a.orgId}/board/${a.boardId}/1-1.ndjson.gz`;
      const original = objects.get(path);
      if (!original) throw new Error("missing shipped fixture segment");
      const event = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(Uint8Array.from(original))));
      objects.set(path, Bun.gzipSync(`${JSON.stringify({ ...event, org_id: b.orgId })}\n`));
      await expect(restorePostgres(db.url, bucket, { org: "alpha" }, report, deps)).rejects.toMatchObject({
        code: "invalid_request",
      });
      objects.set(path, original);
      await restorePostgres(db.url, bucket, { org: "alpha" }, report, deps);
      expect(reports).toEqual(["alpha: 4"]);
      expect((await store.platform().showOperatorOrg("alpha"))?.attachmentBytes).toBe(attachment.size);
      expect(await digest(db.url, a, true)).toBe(expected);
      expect(await digest(db.url, b, false)).toBe(other);
    } finally {
      await store.close();
      await db.drop();
    }
  });

  test("hosted restore advances through contiguous sparse and empty board ranges", async () => {
    const db = await databases.create();
    const store = await postgresDriver({ url: db.url }, () => at);
    const { bucket, objects } = fakeBucket();
    try {
      const keys = await seed(store, "alpha");
      await post(store, keys, "Preserved");
      await ship(store, keys.orgId, bucket);
      await loseOrgData(db.url, keys.orgId);
      const prefix = `org/${keys.orgId}/board/${keys.boardId}/`;
      const first = objects.get(`${prefix}1-1.ndjson.gz`);
      if (!first) throw new Error("missing fixture segment");
      // A shorter segment can remain in the bucket after a timeline change.
      objects.set(`${prefix}1-2.ndjson.gz`, first);
      const empty = Bun.gzipSync("");
      const restore = () => restorePostgres(db.url, bucket, { org: "alpha" }, () => {}, deps);
      objects.set(`${prefix}4-4.ndjson.gz`, empty);
      await expect(restore()).rejects.toMatchObject({
        code: "invalid_request",
        message: expect.stringContaining("Missing backup segment"),
      });
      objects.delete(`${prefix}4-4.ndjson.gz`);
      objects.set(`${prefix}3-4.ndjson.gz`, empty);
      await restore();
      const board = store.board(testScope(keys));
      const page = await board.readEvents(0);
      expect(page.head).toBe(4);
      expect(page.events.map(({ id }) => id)).toEqual([1]);
      await post(store, keys, "Next");
      expect((await board.readEvents(4)).events.map(({ id }) => id)).toEqual([5]);
    } finally {
      await store.close();
      await db.drop();
    }
  });

  test("restore --after-dump uses dump positions and replays each later event once", async () => {
    const [source, target] = await Promise.all([databases.create(), databases.create()]);
    const store = await postgresDriver({ url: source.url }, () => at);
    const { bucket } = fakeBucket();
    try {
      const tenants = await Promise.all(slugOf.map((slug) => seed(store, slug)));
      for (const keys of tenants) await post(store, keys, "Before dump");
      await restoreDump(store, bucket, target.url);
      for (const [index, keys] of tenants.entries()) {
        await post(store, keys, "After dump", index === 0);
        const slug = slugOf[index];
        if (!slug) throw new Error("missing fixture slug");
        await store
          .org(testOrgScope(keys.orgId))
          .createBoard(
            boards.decideCreateBoard({ slug: "later", name: "Later" }, { by: `ob:user:u_${slug}`, now: at }),
            `u_${slug}`,
          );
        await ship(store, keys.orgId, bucket, index === 0);
      }

      const reports: Record<string, number> = {};
      const report = (slug: string, replayed: number) => {
        reports[slug] = replayed;
      };
      await restorePostgres(target.url, bucket, { afterDump: true }, report, deps);
      expect(reports).toEqual({ alpha: 2, bravo: 2 });
      const expected = new Map<number, string>();
      for (const keys of tenants) {
        const checksum = await digest(source.url, keys, true);
        expected.set(keys.orgId, checksum);
        expect(await digest(target.url, keys, true)).toBe(checksum);
      }
      for await (const key of bucket.list("org/")) {
        if (key.includes("/boards/")) await bucket.delete(key);
      }
      await restorePostgres(target.url, bucket, { afterDump: true }, report, deps);
      expect(reports).toEqual({ alpha: 0, bravo: 0 });
      for (const keys of tenants)
        expect(await digest(target.url, keys, true)).toBe(expected.get(keys.orgId) ?? "missing source digest");
    } finally {
      await store.close();
      await Promise.all([source.drop(), target.drop()]);
    }
  });
}
