import { expect, test } from "bun:test";
import type { claimTask, createConnection, createWebhook, OutputOf, pullWatcherMatches } from "@openboard/contract";
import { type BoardKeys, type Store, USAGE_ROLLUP_JOB } from "@openboard/ports";
import { testOrgScope, testScope } from "@openboard/ports/testkit";
import { BOARD_URL, call, makeApp, NOW } from "../support/app.ts";
import { openSnapshotStore } from "../support/drivers.ts";

const day = 86_400_000;

async function createTask(app: ReturnType<typeof makeApp>, text: string) {
  const created = await call(app, "POST", "/tasks", { channel: "ops", text });
  expect(created.status).toBe(201);
  const { task } = (await created.json()) as Pick<OutputOf<typeof claimTask>, "task">;
  return `/tasks/${task.id}`;
}

async function proof(claimed: Promise<Response>) {
  const response = await claimed;
  expect(response.status).toBe(200);
  const {
    claim: { epoch, token },
  } = (await response.json()) as OutputOf<typeof claimTask>;
  return { epoch, token };
}

async function rollup(store: Store, keys: BoardKeys, now: number) {
  const lease = { instanceId: "fixture-usage", claimedAt: now };
  const { job } = await store.jobs.claim([USAGE_ROLLUP_JOB], lease);
  if (!job) throw new Error("missing usage rollup for renewals");
  expect(await store.org(testOrgScope(keys.orgId)).rollupUsage(job.boardId, job.id, lease, now)).toBe(true);
}

async function seedRenewals(app: ReturnType<typeof makeApp>) {
  for (const operation of [null, "complete", "fail", "cancel"] as const) {
    const path = await createTask(app, operation ?? "ongoing");
    const leaseProof = await proof(call(app, "POST", `${path}/claim`));
    expect((await call(app, "POST", `${path}/renew`, { ...leaseProof, lease: 1200 })).status).toBe(200);
    if (operation === null) {
      expect((await call(app, "POST", `${path}/renew`, { ...leaseProof, lease: 1800 })).status).toBe(200);
    } else {
      const body =
        operation === "complete"
          ? { ...leaseProof, result: "done" }
          : operation === "fail"
            ? { ...leaseProof, reason: "failed" }
            : { reason: "canceled" };
      expect((await call(app, "POST", `${path}/${operation}`, body)).status).toBe(200);
    }
  }
}

test("compacts old task renewals after usage and log shipping while preserving exact task and message folds", async () => {
  const store = openSnapshotStore(() => NOW);
  const app = makeApp({ store });
  const platform = store.platform();
  const keys = await platform.findBoard("local", "main");
  if (!keys) throw new Error("missing local board");
  try {
    await seedRenewals(app);
    const { rows: before } = await store.tenantRows(keys);
    const ordered = (rows: readonly Record<string, unknown>[] | undefined) =>
      [...(rows ?? [])].sort((a, b) => Number(a.id) - Number(b.id));
    const events = ordered(before.events);
    const renewals = events.filter(({ type }) => type === "task.renewed");
    expect(renewals).toHaveLength(5);
    const cutoff = NOW + 1;

    expect((await platform.compactTaskRenewals(keys, cutoff, false)).deleted).toBe(0);
    const org = store.org(testOrgScope(keys.orgId));
    await rollup(store, keys, NOW + day);

    expect((await platform.compactTaskRenewals(keys, cutoff, true)).deleted).toBe(0);
    await org.shipLogs(
      async () => {},
      () => false,
      () => NOW + day,
    );
    expect((await platform.compactTaskRenewals(keys, cutoff, true)).deleted).toBe(4);
    expect((await platform.compactTaskRenewals(keys, cutoff, true)).deleted).toBe(0);

    const expected = events.filter(({ id, type }) => type !== "task.renewed" || id === renewals[1]?.id);
    expect(ordered((await store.tenantRows(keys)).rows.events)).toEqual(expected);
    expect((await platform.reprojectBoard(keys))?.events).toBe(expected.length);
    const { rows: after } = await store.tenantRows(keys);
    expect(ordered(after.tasks)).toEqual(ordered(before.tasks));
    expect(ordered(after.messages)).toEqual(ordered(before.messages));
  } finally {
    await app.close();
  }
});

test("preserves renewals until their watcher matches and webhook history no longer need them", async () => {
  const store = openSnapshotStore(() => NOW);
  const app = makeApp({ store, secretKey: new Uint8Array(32).fill(12) });
  const platform = store.platform();
  const keys = await platform.findBoard("local", "main");
  if (!keys) throw new Error("missing local board");
  try {
    const path = await createTask(app, "watch this");
    const leaseProof = await proof(call(app, "POST", `${path}/claim`));
    expect((await call(app, "POST", "/watchers", { watch: { all: { tail: "ops --all" } } })).status).toBe(200);
    expect((await call(app, "POST", `${path}/renew`, leaseProof)).status).toBe(200);

    const created = await call(app, "POST", "/x/webhooks", {
      name: "renewals",
      url: "http://127.0.0.1:9000/hook",
      filter: { tail: "ops --all" },
    });
    expect(created.status).toBe(201);
    const { webhook } = (await created.json()) as OutputOf<typeof createWebhook>;
    expect((await call(app, "POST", `${path}/renew`, leaseProof)).status).toBe(200);
    expect((await call(app, "POST", `${path}/complete`, leaseProof)).status).toBe(200);
    await rollup(store, keys, NOW + day);

    const compact = () => platform.compactTaskRenewals(keys, NOW + 1, false);
    expect((await compact()).deleted).toBe(0);
    for (const removed of [1, 0]) {
      const response = await call(app, "GET", "/watchers/matches");
      expect(response.status).toBe(200);
      const {
        matches: [match],
      } = (await response.json()) as OutputOf<typeof pullWatcherMatches>;
      if (!match) throw new Error("missing renewal match");
      expect(match.event.type).toBe("task.renewed");
      expect((await call(app, "POST", `/watchers/matches/${match.id}/ack`, { lease: match.lease })).status).toBe(200);
      expect((await compact()).deleted).toBe(removed);
    }

    const board = store.board(testScope(keys));
    const deliveries = await board.webhookDeliveries(webhook.id, { limit: 10 });
    const delivery = deliveries.deliveries.reduce((first, row) =>
      Number(row.event) < Number(first.event) ? row : first,
    );
    await board.write(async (writer) => {
      const input = await writer.beginWebhookAttempt(delivery.id, "fixture", NOW);
      expect(input).toMatchObject({ event: { type: "task.renewed" } });
      expect(
        await writer.finishWebhookAttempt(delivery.id, 1, { state: "done", now: NOW, status: 200, error: null }),
      ).toBe(true);
    });
    expect((await compact()).deleted).toBe(0);
    expect((await call(app, "POST", `/x/webhooks/${webhook.id}/delete`)).status).toBe(200);
    expect((await compact()).deleted).toBe(1);
  } finally {
    await app.close();
  }
});

test("preserves the agent activity needed to count a late event only once", async () => {
  const midnight = NOW - (NOW % day);
  let now = midnight - 1;
  const store = openSnapshotStore(() => now);
  const app = makeApp({ store, now: () => now });
  const platform = store.platform();
  const keys = await platform.findBoard("local", "main");
  if (!keys) throw new Error("missing local board");
  try {
    const connection = await call(app, "POST", "/x/connections", { name: "agent", direct: true, can: { ops: "all" } });
    expect(connection.status).toBe(201);
    const { secret } = (await connection.json()) as OutputOf<typeof createConnection>;
    const post = (path: string, body: object) =>
      app.fetch(
        new Request(`${BOARD_URL}${path}`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${secret}`,
            "content-type": "application/json",
            "x-board-profile": "runner",
          },
          body: JSON.stringify(body),
        }),
      );
    const path = await createTask(app, "renew across midnight");
    const leaseProof = await proof(post(`${path}/claim`, {}));
    now = midnight;
    for (const lease of [1200, 1800]) {
      expect((await post(`${path}/renew`, { ...leaseProof, lease })).status).toBe(200);
    }
    now = midnight + day;
    expect((await call(app, "POST", `${path}/cancel`, { reason: "finished" })).status).toBe(200);
    await rollup(store, keys, now);
    await rollup(store, keys, now);
    const agents = async () =>
      Number(
        (await store.tenantRows(keys)).rows.usage_daily?.find(({ day }) => Number(day) === midnight)?.active_agents,
      );
    expect(await agents()).toBe(1);
    expect((await platform.compactTaskRenewals(keys, now, false)).deleted).toBe(1);

    now = midnight + 1;
    expect((await post("/messages", { channel: "ops", text: "late event" })).status).toBe(201);
    expect(await agents()).toBe(1);
  } finally {
    await app.close();
  }
});
