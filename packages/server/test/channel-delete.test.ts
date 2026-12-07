import { expect, test } from "bun:test";
import type {
  Attachment,
  createConnection,
  createSchedule,
  createTask,
  listChannels,
  OutputOf,
  postMessage,
} from "@openboard/contract";
import { BLOB_GC_JOB, type BoardScope } from "@openboard/ports";
import { testOrgScope, testScope } from "@openboard/ports/testkit";
import { scheduleSendJob } from "../src/jobs/schedules.ts";
import { BOARD_URL, call, makeApp, NOW, OWNER } from "./support/app.ts";
import { openSnapshotStore } from "./support/drivers.ts";

const path = "dev";
const remove = "/x/channels/delete";
const day = 86_400_000;

function fixture(clock = () => NOW) {
  const store = openSnapshotStore(clock);
  const app = makeApp({ store, now: clock, secretKey: new Uint8Array(32).fill(12) });
  const platform = store.platform();
  const keys = async () => {
    const found = await platform.findBoard("local", "main");
    if (!found) throw new Error("missing local board");
    return found;
  };
  const post = (route: string, body?: unknown) => call(app, "POST", route, body);
  return { store, app, platform, keys, post, get: (route: string) => call(app, "GET", route) };
}

test("deleting an archived channel removes its exact projection and preserves replay, audit and stored bytes", async () => {
  const { app, store, platform, keys, post, get } = fixture();
  const batch = { channel: path, id: "reusable", tasks: [{ text: "old task" }] };
  try {
    expect((await post("/channels", { path })).status).toBe(201);
    expect((await post("/messages", { channel: "dev/child", text: "keep café" })).status).toBe(201);
    expect((await post("/tasks", { channel: path, text: "claimed task", claim: true })).status).toBe(201);
    expect((await post("/tasks/batch", batch)).status).toBe(201);
    const message = await post("/messages", { channel: path, text: "remove 🧪", id: "reusable-message" });
    const {
      message: { id },
    } = (await message.json()) as OutputOf<typeof postMessage>;
    const scheduled = await post("/schedules", { channel: path, text: "later 🌱", in: "30s" });
    const { schedule } = (await scheduled.json()) as OutputOf<typeof createSchedule>;
    const obsolete = await post("/schedules", { channel: path, text: "canceled Ω", in: "1m" });
    const canceled = ((await obsolete.json()) as OutputOf<typeof createSchedule>).schedule;
    expect((await post(`/schedules/${canceled.id}/cancel`)).status).toBe(200);
    expect((await post("/x/channels/archive", { path })).status).toBe(200);
    const before = (await (await get("/channels?archived=include")).json()) as OutputOf<typeof listChannels>;

    const rejected = await post(remove, { path, force: false });
    expect(rejected.status).toBe(409);
    expect(await rejected.json()).toMatchObject({
      error: {
        code: "channel_not_empty",
        message: expect.stringContaining("3 messages, 2 tasks and 1 pending schedules"),
        next: [{ kind: "run", argv: ["ob", "channels", "delete", path, "--force"] }],
      },
    });
    const counts = { path, messages: 3, tasks: 2, schedules: 1 };
    const deleted = await post(remove, { path, force: true });
    expect(await deleted.json()).toEqual({ ...counts, deleted: true });
    expect((await get(`/messages/${id}`)).status).toBe(404);
    expect(await (await get("/schedules?all=true")).json()).toMatchObject({ schedules: [] });
    expect(await (await get("/channels?archived=include")).json()).toMatchObject({ channels: [before.channels[1]] });
    expect(await (await get(`/events?all=true&after=${before.cursor}`)).json()).toMatchObject({ events: [] });
    expect(await (await get(`/x/audit?after=${before.cursor}`)).json()).toMatchObject({
      events: [{ type: "ob.channel.deleted", payload: counts }],
    });

    const scope = await keys();
    const rows = (await store.tenantRows(scope)).rows;
    expect(rows.events).toContainEqual(expect.objectContaining({ type: "message.posted", id: expect.anything() }));
    expect(rows.jobs?.filter(({ kind }) => kind === "task-expiry" || kind === "schedule-send")).toEqual([]);
    const stored = Number(rows.boards?.[0]?.stored_bytes);
    expect(stored).toBe(new TextEncoder().encode("keep café").length + 2);
    await platform.reprojectBoard(scope);
    expect(Number((await store.tenantRows(scope)).rows.boards?.[0]?.stored_bytes)).toBe(stored);

    expect((await post("/messages", { channel: path, text: "fresh", id: "reusable-message" })).status).toBe(201);
    expect(
      await store
        .board(testScope(scope))
        .write(async (writer) => scheduleSendJob(writer, { id: schedule.id, n: 0 }, NOW + day)),
    ).toBe(false);
    expect((await post("/tasks/batch", batch)).status).toBe(201);
    const liveRows = (await store.tenantRows(scope)).rows;
    await platform.reprojectBoard(scope);
    const replay = (await store.tenantRows(scope)).rows;
    for (const table of ["events", "messages", "terms", "tasks", "task_needs", "task_batches", "channels"]) {
      expect(replay[table]?.map((row) => JSON.stringify(row)).sort()).toEqual(
        liveRows[table]?.map((row) => JSON.stringify(row)).sort(),
      );
    }
    expect(Number(replay.boards?.[0]?.stored_bytes)).toBe(Number(liveRows.boards?.[0]?.stored_bytes));
  } finally {
    await app.close();
  }
});

test("force cannot remove tasks needed in a subchannel, but can remove internal and outgoing dependencies", async () => {
  const { app, store, keys, post } = fixture();
  async function task(channel: string, needs: string[] = []) {
    const response = await post("/tasks", { channel, text: "task", needs });
    expect(response.status).toBe(201);
    return ((await response.json()) as OutputOf<typeof createTask>).task.id;
  }
  try {
    const outside = await task("other");
    const inside = await task(path, [outside]);
    await task(path, [inside]);
    const dependent = await task("dev/child", [inside]);
    const refusal = await post(remove, { path, force: true });
    expect(refusal.status).toBe(409);
    expect(await refusal.json()).toMatchObject({
      error: { code: "channel_has_dependents", hint: expect.stringContaining(dependent) },
    });
    expect((await post(`/tasks/${dependent}/needs`, { needs: [outside] })).status).toBe(200);
    expect((await post(remove, { path, force: true })).status).toBe(200);
    const { rows } = await store.tenantRows(await keys());
    expect(rows.task_needs?.map(({ task, needs }) => [String(task), String(needs)])).toEqual([[dependent, outside]]);
    expect(rows.tasks?.map(({ channel }) => channel).sort()).toEqual(["dev/child", "other"]);
  } finally {
    await app.close();
  }
});

test("channel deletion enqueues collection of orphan attachments and retains shared attachments across replay", async () => {
  let now = NOW;
  const { app, store, platform, keys, post } = fixture(() => now);
  async function upload(body: string) {
    const response = await app.fetch(
      new Request(`${BOARD_URL}/attachments`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${OWNER.token}`,
          "x-board-filename": "fixture.txt",
          "content-type": "text/plain",
        },
        body,
      }),
    );
    expect(response.status).toBe(201);
    return ((await response.json()) as { attachment: Attachment }).attachment.id;
  }
  try {
    const orphan = await upload("orphan");
    const shared = await upload("shared");
    expect((await post("/messages", { channel: path, attachments: [orphan, shared] })).status).toBe(201);
    expect((await post("/messages", { channel: "dev/child", attachments: [shared] })).status).toBe(201);
    const scope = await keys();
    const board = store.board(testScope(scope));
    now += day;
    const lease = { instanceId: "collect-fixture", claimedAt: now };
    for (const attachment of [orphan, shared]) {
      const { job } = await store.jobs.claim([BLOB_GC_JOB], lease);
      if (!job) throw new Error(`missing first collection job for ${attachment}`);
      expect(await board.collectAttachment(job.id, lease)).toBe(false);
    }
    expect((await post(remove, { path, force: true })).status).toBe(200);
    const marks = async () =>
      (await store.tenantRows(scope)).rows.attachments?.map(({ id, attached }) => [id, Number(attached)]).sort();
    const expected = [
      [orphan, 0],
      [shared, 1],
    ].sort();
    expect(await marks()).toEqual(expected);
    await platform.reprojectBoard(scope);
    expect(await marks()).toEqual(expected);
    const { job } = await store.jobs.claim([BLOB_GC_JOB], lease);
    if (!job) throw new Error("missing orphan collection job");
    expect(await board.collectAttachment(job.id, lease, true)).toBe(false);
    const backedUp: string[] = [];
    await store.org(testOrgScope(scope.orgId)).shipLogs(
      async () => {},
      () => false,
      () => now,
      async ({ id }) => {
        backedUp.push(id);
      },
    );
    expect(backedUp.sort()).toEqual([orphan, shared].sort());
    now += 60_000;
    const retryLease = { ...lease, claimedAt: now };
    const retry = await store.jobs.claim([BLOB_GC_JOB], retryLease);
    if (!retry.job) throw new Error("missing collection retry");
    expect(await board.collectAttachment(retry.job.id, retryLease, true)).toBe(true);
    expect(await board.attachments([orphan, shared])).toMatchObject([{ attachment: { id: shared } }]);
  } finally {
    await app.close();
  }
});

test("channel deletion retires queued watcher matches and webhook deliveries", async () => {
  const { app, store, keys, post, get } = fixture();
  try {
    expect((await post("/watchers", { watch: { triage: { tail: path } } })).status).toBe(200);
    await post("/x/webhooks", {
      name: "triage",
      url: "http://127.0.0.1:9000/hook",
      filter: { tail: path },
    });
    expect((await post("/messages", { channel: path, text: "old content" })).status).toBe(201);
    const scope = await keys();
    const before = (await store.tenantRows(scope)).rows;
    expect(before.watcher_matches).toHaveLength(1);
    expect(before.webhook_deliveries).toMatchObject([{ state: "pending" }]);
    expect((await post(remove, { path, force: true })).status).toBe(200);
    const after = (await store.tenantRows(scope)).rows;
    expect(after.watcher_matches).toEqual([]);
    expect(after.webhook_deliveries).toMatchObject([{ state: "skipped" }]);
    expect(after.jobs?.filter(({ kind }) => kind === "webhook-delivery")).toEqual([]);
    expect(await (await get("/watchers/matches")).json()).toEqual({ matches: [] });
  } finally {
    await app.close();
  }
});

test("a post that waited behind deletion cannot recreate a channel using a revoked grant", async () => {
  const backing = openSnapshotStore(() => NOW);
  const waiting = Promise.withResolvers<void>();
  const released = Promise.withResolvers<void>();
  let pause = false;
  const app = makeApp({
    store: {
      ...backing,
      board(scope: BoardScope) {
        const board = backing.board(scope);
        const write: typeof board.write = async (fn, as, target) => {
          if (pause && target === path) {
            pause = false;
            waiting.resolve();
            await released.promise;
          }
          return board.write(fn, as, target);
        };
        return new Proxy(board, {
          get: (target, method) => (method === "write" ? write : Reflect.get(target, method)),
        });
      },
    },
  });
  try {
    const [writer] = app.instances;
    if (!writer) throw new Error("missing writer instance");
    const creator = await call(app, "POST", "/x/connections", {
      name: "writer",
      can: { [path]: ["post"] },
      direct: true,
    });
    expect(creator.status).toBe(201);
    const { secret } = (await creator.json()) as OutputOf<typeof createConnection>;
    expect((await call(app, "POST", "/channels", { path })).status).toBe(201);
    pause = true;
    const post = writer.fetch(
      new Request(`${BOARD_URL}/messages`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ channel: path, text: "stale write" }),
      }),
    );
    await Promise.race([
      waiting.promise,
      post.then(() => {
        throw new Error("post did not reach the write lock");
      }),
    ]);
    expect((await call(app, "POST", remove, { path })).status).toBe(200);
    released.resolve();
    const result = await post;
    expect(result.status).toBe(403);
    expect(await result.json()).toMatchObject({ error: { code: "forbidden" } });
    expect(await (await call(app, "GET", "/channels")).json()).toMatchObject({ channels: [] });
  } finally {
    released.resolve();
    await app.close();
  }
});
