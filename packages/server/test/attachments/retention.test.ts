import { expect, test } from "bun:test";
import type { Attachment } from "@openboard/contract";
import { ATTACHMENT_RETENTION_JOB, BLOB_GC_JOB } from "@openboard/ports";
import { testOrgScope, testScope } from "@openboard/ports/testkit";
import { compressOperatorAttachments, setOperatorRetention, showOperatorOrg } from "../../src/index.ts";
import { BOARD_URL, call, makeApp, NOW, OWNER } from "../support/app.ts";
import { openSnapshotStore } from "../support/drivers.ts";

const day = 86_400_000;
const operator = { slug: "local", name: "operator", reason: "rolling file retention" };

async function fixture() {
  let at = NOW;
  const now = () => at;
  const store = openSnapshotStore(now);
  const app = makeApp({ store, now });
  const platform = store.platform();
  const keys = await platform.findBoard("local", "main");
  if (!keys) throw new Error("Missing local board");
  const board = store.board(testScope(keys));
  const org = store.org(testOrgScope(keys.orgId));
  const usage = () => showOperatorOrg(platform, "local");
  const policy = (days: number | null) => setOperatorRetention(platform, { ...operator, days }, now);
  const limit = (storedBytes: number) => platform.setOrgQuotas(keys.orgId, { storedBytes });
  const post = (path: string, body: object) => call(app, "POST", path, body);
  const get = (id: string) => call(app, "GET", `/attachments/${id}`);
  const send = (body: string) =>
    app.fetch(
      new Request(`${BOARD_URL}/attachments`, {
        method: "POST",
        body,
        headers: {
          authorization: `Bearer ${OWNER.token}`,
          "content-type": "text/plain",
          "x-board-filename": "example.txt",
        },
      }),
    );
  async function upload(body: string) {
    const res = await send(body);
    expect(res.status).toBe(201);
    return ((await res.json()) as { attachment: Attachment }).attachment.id;
  }
  async function attach(body: string) {
    const id = await upload(body);
    const res = await post("/messages", { channel: "dev", text: "body", attachments: [id] });
    expect(res.status).toBe(201);
    return { id, message: ((await res.json()) as { message: { id: string } }).message.id };
  }
  async function collect(protect = false, kind = ATTACHMENT_RETENTION_JOB) {
    const lease = { instanceId: "runner", claimedAt: at };
    const { job } = await store.jobs.claim([kind], lease);
    if (!job) return null;
    return board.collectAttachment(job.id, lease, protect);
  }
  async function ship() {
    await org.shipLogs(
      async () => {},
      () => false,
      now,
      async () => {},
    );
  }
  return {
    app,
    store,
    platform,
    keys,
    board,
    usage,
    policy,
    limit,
    post,
    get,
    send,
    upload,
    attach,
    collect,
    ship,
    now,
    advance: (ms: number) => {
      at += ms;
    },
    [Symbol.asyncDispose]: () => app.close(),
  };
}

test("age expiry covers existing and new references, keeps text and refunds the compressed charge only once", async () => {
  await using f = await fixture();
  const data = "compress".repeat(1024);
  await compressOperatorAttachments(f.platform, operator, f.now);
  const first = await f.attach(data);
  expect((await f.usage()).attachmentRetentionDays).toBeNull();
  expect(await f.collect()).toBeNull();
  await f.policy(30);
  const charge = (await f.usage()).attachmentBytes;
  expect(charge).toBeLessThan(data.length);
  f.advance(day);
  const newer = await f.attach(data);
  f.advance(29 * day - 60_000);
  expect(await f.collect()).toBe(false);
  expect(await (await f.get(first.id)).text()).toBe(data);
  f.advance(60_000);
  expect(await f.collect()).toBe(true);
  expect((await f.get(first.id)).status).toBe(404);
  expect((await f.usage()).attachmentBytes).toBe(charge);
  expect(await (await f.get(newer.id)).text()).toBe(data);
  expect(await (await call(f.app, "GET", `/messages/${first.message}`)).json()).toMatchObject({
    message: { text: "body" },
  });
  f.advance(day);
  expect(await f.collect()).toBe(true);
  expect((await f.usage()).attachmentBytes).toBe(0);
  expect(await f.collect()).toBeNull();
  await f.platform.reprojectBoard(f.keys);
  expect((await f.get(first.id)).status).toBe(404);
  expect((await f.get(newer.id)).status).toBe(404);
  if (f.store.blobFiles) {
    while ((await f.collect(false, BLOB_GC_JOB)) !== null) {}
    expect(await f.store.blobFiles(f.keys.orgId)).toHaveLength(0);
  } else expect((await f.store.databaseRows()).blobs).toHaveLength(0);
});

test("admission evicts only as many of the oldest files as needed, preserving duplicate uploads and the text reserve", async () => {
  await using f = await fixture();
  const a = await f.attach("a".repeat(36));
  f.advance(1);
  const b = await f.attach("b".repeat(36));
  await f.limit(100);
  const used = (await f.usage()).storedBytes;
  const payload = "c".repeat(100 - used);
  expect((await f.send(payload)).status).toBe(429);
  await f.policy(30);
  expect((await f.send("b".repeat(36))).status).toBe(201);
  expect(await (await f.get(a.id)).text()).toBe("a".repeat(36));
  expect((await f.send(payload)).status).toBe(201);
  expect((await f.get(a.id)).status).toBe(404);
  expect(await (await f.get(b.id)).text()).toBe("b".repeat(36));
  expect(await f.usage()).toMatchObject({ storedBytes: 64, uploadBytesRemaining: 35, remainingBytes: 36 });
});

test("pressure skips a shared hash until its newest copy and only evicts a file that releases bytes", async () => {
  await using f = await fixture();
  await f.policy(30);
  const first = await f.attach("a".repeat(10));
  f.advance(1);
  const middle = await f.attach("b".repeat(10));
  f.advance(1);
  const latest = await f.attach("a".repeat(10));
  await f.limit(45);
  expect((await f.send("c".repeat(12))).status).toBe(201);
  expect((await f.get(first.id)).status).toBe(200);
  expect((await f.get(middle.id)).status).toBe(404);
  expect((await f.get(latest.id)).status).toBe(200);
  expect((await f.usage()).attachmentBytes).toBe(22);
});

test("simultaneous uploads cannot spend the same reclaimed bytes twice", async () => {
  await using f = await fixture();
  await f.policy(30);
  const first = await f.attach("a".repeat(24));
  await f.limit(30);
  const replies = await Promise.all([f.send("b".repeat(24)), f.send("c".repeat(24))]);
  expect(replies.map((r) => r.status).sort()).toEqual([201, 429]);
  expect((await f.get(first.id)).status).toBe(404);
  expect((await f.usage()).storedBytes).toBe(30);
});

test("an insertion failure after eviction rolls back removed files, charges and cleanup", async () => {
  await using f = await fixture();
  await f.policy(30);
  const first = await f.attach("a".repeat(20));
  f.advance(1);
  const second = await f.attach("b".repeat(20));
  await f.limit(52);
  const bytes = new TextEncoder().encode("collision");
  const duplicate = { id: second.id, name: "new.txt", size: bytes.length, type: "text/plain" };
  await expect(
    f.board.uploadAttachment(
      duplicate,
      Bun.CryptoHasher.hash("sha256", bytes, "hex"),
      "ob:user:fixture",
      bytes,
      f.now(),
      false,
    ),
  ).rejects.toThrow();
  expect(await f.collect(false, BLOB_GC_JOB)).toBeNull();
  expect(await (await f.get(first.id)).text()).toBe("a".repeat(20));
  expect(await (await f.get(second.id)).text()).toBe("b".repeat(20));
  expect((await f.usage()).storedBytes).toBe(52);
});

test("an upload that cannot fit leaves the original files untouched, including pending and unshipped references", async () => {
  await using f = await fixture();
  await f.policy(30);
  const a = await f.attach("old");
  await f.upload("unattached");
  await f.limit((await f.usage()).storedBytes);
  expect((await f.send("more")).status).toBe(429);
  const bytes = new TextEncoder().encode("new");
  const file = { id: "att_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", name: "new.txt", size: 3, type: "text/plain" };
  const put = () =>
    f.board.uploadAttachment(
      file,
      Bun.CryptoHasher.hash("sha256", bytes, "hex"),
      "ob:user:fixture",
      bytes,
      f.now(),
      true,
    );
  await expect(put()).rejects.toMatchObject({ code: "quota_exceeded" });
  expect(await (await f.get(a.id)).text()).toBe("old");
  await f.ship();
  await put();
  expect((await f.get(a.id)).status).toBe(404);
  expect((await f.usage()).attachmentBytes).toBe(13);
});

test("pending schedules and unshipped files survive age collection until both holds clear", async () => {
  await using f = await fixture();
  await f.policy(1);
  const file = await f.attach("scheduled");
  const res = await f.post("/schedules", { channel: "dev", text: "send", attachments: [file.id], in: "2d" });
  expect(res.status).toBe(201);
  const { schedule } = (await res.json()) as { schedule: { id: string } };
  f.advance(day);
  expect(await f.collect()).toBe(false);
  expect((await f.post(`/schedules/${schedule.id}/cancel`, {})).status).toBe(200);
  f.advance(60_000);
  expect(await f.collect(true)).toBe(false);
  await f.ship();
  f.advance(60_000);
  expect(await f.collect(true)).toBe(true);
  expect((await f.get(file.id)).status).toBe(404);
});

test("only one collector wins a lease and disabling retention cancels an already claimed sweep", async () => {
  await using f = await fixture();
  const a = await f.attach("safe");
  await f.policy(30);
  await f.policy(1);
  f.advance(day);
  const lease = { instanceId: "leader", claimedAt: f.now() };
  const claim = () => f.store.jobs.claim([ATTACHMENT_RETENTION_JOB], lease);
  const picked = (await Promise.all([claim(), claim()])).flatMap((x) => (x.job ? [x.job] : []));
  expect(picked).toHaveLength(1);
  const job = picked[0];
  if (!job) throw new Error("expected a retention job");
  await f.policy(null);
  expect(await f.board.collectAttachment(job.id, lease, false)).toBe(false);
  expect(await f.collect()).toBeNull();
  expect(await (await f.get(a.id)).text()).toBe("safe");
});
