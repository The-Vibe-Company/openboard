import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { BLOB_GC_JOB, type BoardKeys, PURGE_ORG_JOB, SCHEDULE_SEND_JOB, type Store } from "@openboard/ports";
import { testOrgScope, testScope } from "@openboard/ports/testkit";
import { createApp, maintenanceJobs } from "../../src/index.ts";
import { type Seeded, seed, signIn, type Tenant } from "../isolation/seed.ts";
import { LOCAL_OWNER, NOW, PUBLIC_URL } from "../support/app.ts";
import { openSnapshotStore } from "../support/drivers.ts";
import { postgresTestUrl } from "../support/env.ts";
import { fixtureFor, keysFor } from "./ship-fixture.ts";

const day = 86_400_000;
const due = NOW + day * 30;
const rateWindow = NOW + 60 * day;
const hosted = postgresTestUrl() !== undefined;

function clockFor(instances: number) {
  let now = NOW;
  const timers = new Map<() => void | Promise<void>, number>();
  const armed = Promise.withResolvers<void>();
  return {
    now: () => now,
    armed: armed.promise,
    schedule(delay: number, run: () => void | Promise<void>) {
      timers.set(run, now + delay);
      if (timers.size === instances) armed.resolve();
      return () => {
        timers.delete(run);
      };
    },
    async advance(at: number) {
      now = at;
      await Promise.all(
        [...timers]
          .filter(([, time]) => time <= at)
          .map(async ([run]) => {
            timers.delete(run);
            await run();
          }),
      );
    },
  };
}

function runner(
  store: Store,
  instanceId: string,
  clock: ReturnType<typeof clockFor>,
  completed: string[],
  polls: string[],
) {
  return createApp(
    { mode: "local", instanceId, publicUrl: PUBLIC_URL, localOwner: LOCAL_OWNER },
    {
      store,
      blobs: store.blobs,
      jobs: {
        ...store.jobs,
        claim: (kinds, lease) => {
          polls.push(instanceId);
          return store.jobs.claim(kinds, lease);
        },
      },
    },
    {
      now: clock.now,
      schedule: clock.schedule,
      requestId: () => instanceId,
      randomBytes: (size) => new Uint8Array(size),
      log: {
        warn() {},
        info(message, fields) {
          if (message === "job completed" && fields.kind === PURGE_ORG_JOB) completed.push(instanceId);
        },
        error(message) {
          throw new Error(message);
        },
      },
    },
    maintenanceJobs,
  );
}

function digest(rows: Record<string, unknown[]>) {
  return createHash("sha256")
    .update(
      JSON.stringify(
        Object.entries(rows).map(([table, records]) => [
          table,
          records
            .map((row) => JSON.stringify(row, (_, value) => (typeof value === "bigint" ? String(value) : value)))
            .sort(),
        ]),
      ),
    )
    .digest("hex");
}

async function seedSibling(
  store: ReturnType<typeof openSnapshotStore>,
  send: Seeded["send"],
  tenant: Tenant,
): Promise<BoardKeys> {
  const create = await send("POST", `/api/x/orgs/${tenant.org}/boards`, tenant.session, { slug: "ops", name: "Ops" });
  expect(create.status).toBe(201);
  const keys = await store.platform().findBoard(tenant.org, "ops");
  if (!keys) throw new Error("missing sibling board");
  const task = async (text: string) => {
    const response = await send("POST", `/api/${tenant.org}/ops/tasks`, tenant.session, { channel: "dev", text });
    expect(response.status).toBe(201);
    return Number(((await response.json()) as { task: { id: string } }).task.id);
  };
  const needed = await task("Prerequisite");
  const dependent = await task("Dependent");
  // This fold exists before the dependency operation ships.
  await store.seedTaskNeed(keys, dependent, needed);
  await store.org(testOrgScope(keys.orgId)).takeRate("purge-fixture", 1, rateWindow, NOW);
  await store.board(testScope(keys)).takeRate("purge-fixture", 1, rateWindow, NOW);
  return keys;
}

function expectSeeded(rows: Record<string, Record<string, unknown>[]>, legacy: boolean) {
  for (const table of [
    "events",
    "messages",
    "connections",
    "connection_agents",
    "memberships",
    "invitations",
    "org_events",
    "boards",
    "task_needs",
    "grant_principals",
    "tenant_rate_counters",
  ]) {
    expect(rows[table]?.length, table).toBeGreaterThan(0);
  }
  expect(rows.boards).toHaveLength(2);
  expect(rows.jobs?.filter(({ kind }) => kind === SCHEDULE_SEND_JOB)).toHaveLength(1);
  expect(rows.jobs?.filter(({ kind }) => kind === PURGE_ORG_JOB)).toHaveLength(legacy ? 0 : 1);
}

const mode = hosted ? "postgres: two runners" : "sqlite: due timer";
for (const legacy of [false, true]) {
  test(`${mode} purge only the deleted organization at day 30 (${legacy ? "legacy tombstone" : "queued job"})`, async () => {
    const clock = clockFor(hosted ? 2 : 1);
    const store = openSnapshotStore(clock.now);
    const siblings: number[] = [];
    const { app, b, deleted, deletedKeys, send } = await seed(
      store,
      async (send, tenant) => {
        siblings.push((await seedSibling(store, send, tenant)).boardId);
      },
      "32d",
    );
    if (legacy) await store.simulateLegacyDeletion(deletedKeys.orgId);
    const other = await store.platform().findBoard(b.org, b.board);
    if (!other) throw new Error("missing surviving board");
    await store.org(testOrgScope(other.orgId)).takeRate("purge-fixture", 1, rateWindow, NOW);
    const completed: string[] = [];
    const polls: string[] = [];
    const first = runner(store, "one", clock, completed, polls);
    const second = store.sibling && runner(store.sibling(), "two", clock, completed, polls);
    const snapshot = () => store.tenantRows(deletedKeys, siblings);
    const otherDigest = async () => digest((await store.tenantRows(other)).rows);
    try {
      // The seeded uploads are attached. Let their checks finish before taking the purge snapshots.
      await clock.armed;
      await clock.advance(NOW + day);
      const before = await snapshot();
      expect(before.missing).toEqual([]);
      expectSeeded(before.rows, legacy);
      const deletedBlob = {
        orgId: deletedKeys.orgId,
        sha256: createHash("sha256").update(deleted.marker).digest("hex"),
      };
      expect(await new Response(await store.blobs.get(deletedBlob)).text()).toBe(deleted.marker);
      const surviving = await otherDigest();
      await clock.advance(NOW + 29 * day);
      expect(completed).toEqual([]);
      expect(digest((await snapshot()).rows)).toBe(digest(before.rows));
      expect(await store.jobs.claim([PURGE_ORG_JOB], { instanceId: "early", claimedAt: due - 1 })).toEqual({
        job: null,
        nextDue: due,
      });
      polls.length = 0;
      await clock.advance(due);
      expect(new Set(polls)).toEqual(new Set(hosted ? ["one", "two"] : ["one"]));
      expect(completed).toHaveLength(1);
      const after = await snapshot();
      expect(Object.values(after.rows).flat()).toEqual([]);
      expect(await store.blobs.get(deletedBlob)).toBeNull();
      const otherBlob = { orgId: other.orgId, sha256: createHash("sha256").update(b.marker).digest("hex") };
      expect(await new Response(await store.blobs.get(otherBlob)).text()).toBe(b.marker);
      expect(await otherDigest()).toBe(surviving);
      // The retention sweep can remove the original sessions before the slug-reuse check.
      const newcomer = await signIn(store, "newcomer", "g");
      const reuse = await send("POST", "/api/x/orgs", newcomer.headers, { slug: deleted.org, name: "Reuse" });
      expect(reuse.status).toBe(409);
      expect(await reuse.json()).toMatchObject({ error: { code: "slug_taken" } });
      const job = before.rows.jobs?.find(({ kind }) => kind === PURGE_ORG_JOB);
      const [winner] = completed;
      if (!winner) throw new Error("no completed purge");
      if (job) {
        const org = store.org(testOrgScope(deletedKeys.orgId));
        expect(
          await org.purgeOrg(deletedKeys.boardId, String(job.id), { instanceId: winner, claimedAt: due }, due),
        ).toBe(false);
      }
      await clock.advance(due + day);
      expect(completed).toEqual([winner]);
      expect(await snapshot()).toEqual(after);
      expect(await otherDigest()).toBe(surviving);
    } finally {
      await Promise.all([first.close(), second?.close(), app.close()]);
    }
  });
}

test("purge commits a bounded batch and another lease resumes with the restore fence intact", async () => {
  const store = openSnapshotStore(() => NOW);
  const { app, a, send } = await fixtureFor(store, false);
  try {
    const keys = await keysFor(store, "alpha", "main");
    const org = store.org(testOrgScope(keys.orgId));
    const purges = async () => (await store.tenantRows(keys)).rows.jobs ?? [];
    const prefixes: string[] = [];
    await store.board(testScope(keys)).write(async (writer) => {
      for (let i = 0; i < 1001; i++) await writer.enqueue("purge-backlog", NOW, {});
    });
    expect((await send("/api/x/orgs/alpha/delete", a)).status).toBe(200);
    const lease = { instanceId: "first", claimedAt: due };
    const { job } = await store.jobs.claim([PURGE_ORG_JOB], lease);
    if (!job) throw new Error("missing purge job");
    const deleteBackup = async () => {
      prefixes.push("purged");
    };
    expect(await org.purgeOrg(keys.boardId, job.id, lease, due, deleteBackup)).toBe(false);
    const remaining = await purges();
    expect(remaining.some(({ kind }) => kind === "purge-backlog")).toBe(true);
    const continuation = remaining.find(({ kind }) => kind === PURGE_ORG_JOB);
    expect(JSON.parse(String(continuation?.payload))).toMatchObject({ purgeStarted: true, storageCleared: true });
    expect(await org.purgeOrg(keys.boardId, job.id, lease, due, deleteBackup)).toBe(false);
    const resumed = { instanceId: "second", claimedAt: due };
    const { job: next } = await store.jobs.claim([PURGE_ORG_JOB], resumed);
    if (!next) throw new Error("missing continuation");
    expect(next.id).not.toBe(job.id);
    expect(await org.purgeOrg(keys.boardId, next.id, resumed, due, deleteBackup)).toBe(true);
    expect(prefixes).toEqual(["purged"]);
    expect(Object.values((await store.tenantRows(keys)).rows).flat()).toEqual([]);
  } finally {
    await app.close();
  }
});

test("deleting a board cancels its schedules and preserves its blob cleanup and sibling jobs", async () => {
  const store = openSnapshotStore(() => NOW);
  const { app, a, send } = await fixtureFor(store, false);
  try {
    expect((await send("/api/x/orgs/alpha/boards", a, { slug: "ops", name: "Ops" })).status).toBe(201);
    const main = await keysFor(store, "alpha", "main");
    const ops = await keysFor(store, "alpha", "ops");
    for (const keys of [main, ops]) {
      await store.board(testScope(keys)).write(async (writer) => {
        await writer.enqueue(SCHEDULE_SEND_JOB, due, {});
        await writer.enqueue(BLOB_GC_JOB, due, {});
      });
    }
    expect((await send("/api/x/orgs/alpha/boards/ops/delete", a)).status).toBe(200);
    const { rows } = await store.tenantRows(main, [ops.boardId]);
    const jobs = rows.jobs ?? [];
    expect(jobs.filter(({ kind }) => kind === SCHEDULE_SEND_JOB).map(({ board_id }) => Number(board_id))).toEqual([
      main.boardId,
    ]);
    expect(jobs.filter(({ kind }) => kind === BLOB_GC_JOB)).toHaveLength(2);
  } finally {
    await app.close();
  }
});
