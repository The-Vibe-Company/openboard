import { expect, test } from "bun:test";
import type { claimTask, createTaskBatch, createWebhook, listWebhookDeliveries, OutputOf } from "@openboard/contract";
import { WEBHOOK_DELIVERY_JOB } from "@openboard/ports";
import { testScope } from "@openboard/ports/testkit";
import { call, makeApp, NOW } from "./support/app.ts";
import { openCountedStore } from "./support/drivers.ts";

function setup() {
  const { store, counter } = openCountedStore(() => NOW);
  const app = makeApp({ store, secretKey: new Uint8Array(32).fill(12), schedule: () => () => {} });
  const measure = async <T>(operation: () => Promise<T>) => {
    const { statements, roundTrips } = counter;
    const result = await operation();
    return { result, statements: counter.statements - statements, trips: counter.roundTrips - roundTrips };
  };
  return { app, store, measure };
}

test("an idle queue claim and webhook history use only read statements", async () => {
  const { app, store, measure } = setup();
  try {
    const input = { channel: "dev" };
    const idle = await measure(() => call(app, "POST", "/tasks/claim", input));
    expect(idle.result.status).toBe(200);
    expect(await idle.result.json()).toEqual({ task: null });
    expect([idle.statements, idle.trips]).toEqual([3, 3]);

    const webhook = await call(app, "POST", "/x/webhooks", {
      name: "history",
      url: "http://127.0.0.1:9000/hook",
      filter: { tail: "dev", types: ["message.posted"] },
    });
    expect(webhook.status).toBe(201);
    const {
      webhook: { id },
    } = (await webhook.json()) as OutputOf<typeof createWebhook>;
    for (const text of ["first", "second"]) {
      expect((await call(app, "POST", "/messages", { channel: "dev", text })).status).toBe(201);
    }
    const read = (query: string) => measure(() => call(app, "GET", `/x/webhooks/${id}/deliveries?limit=1${query}`));
    const first = await read("");
    expect(first.result.status).toBe(200);
    const page = (await first.result.json()) as OutputOf<typeof listWebhookDeliveries>;
    expect(page.deliveries).toMatchObject([{ state: "pending" }]);
    expect(page.older).toBe(page.deliveries[0]?.id ?? null);
    const next = await read(`&before=${page.older}&state=pending`);
    expect(next.result.status).toBe(200);
    expect(await next.result.json()).toMatchObject({ deliveries: [{ state: "pending" }], older: null });
    expect([first.statements, first.trips, next.statements, next.trips]).toEqual([3, 3, 3, 3]);

    expect((await call(app, "POST", `/x/webhooks/${id}`, { enabled: false })).status).toBe(200);
    const keys = await store.platform().findBoard("local", "main");
    if (!keys) throw new Error("missing test board");
    const board = store.board(testScope(keys));
    const queued = () => store.jobs.dueMetrics([WEBHOOK_DELIVERY_JOB], NOW);
    expect(await queued()).toMatchObject([{ count: 0 }]);
    await board.write(async (writer) => {
      const resume = () => measure(() => writer.resumeWebhookDeliveries(id, NOW));
      expect(await resume()).toMatchObject({ statements: 1, trips: 1 });
      expect(await resume()).toMatchObject({ statements: 1, trips: 1 });
    });
    expect(await queued()).toMatchObject([{ count: 2 }]);
  } finally {
    await app.close();
  }
});

test("a dependency walk takes one query regardless of depth, with a bounded cycle check", async () => {
  const { app, store, measure } = setup();
  try {
    const keys = await store.platform().findBoard("local", "main");
    if (!keys) throw new Error("missing test board");
    const board = store.board(testScope(keys));
    const count = 24;
    const made = await call(app, "POST", "/tasks/batch", {
      channel: "dev",
      tasks: Array.from({ length: count }, (_, index) => ({
        key: `task-${index}`,
        text: `task ${index}`,
        needs: index ? [{ key: `task-${index - 1}` }] : [],
      })),
    });
    expect(made.status).toBe(201);
    const { tasks } = (await made.json()) as OutputOf<typeof createTaskBatch>;
    const ids = tasks.map(({ id }) => Number(id));
    const [target = 0, immediate = 0] = ids;
    const last = ids.at(-1) ?? 0;
    await board.write(async (writer) => {
      const walk = (id: number) => measure(() => writer.walkTaskNeeds([id], target, "all"));
      expect(await walk(immediate)).toEqual({ result: [immediate, target], statements: 1, trips: 1 });
      expect(await walk(last)).toEqual({ result: ids.toReversed(), statements: 1, trips: 1 });
    });
    const refused = await call(app, "POST", `/tasks/${target}/needs`, { needs: [String(last)] });
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: "invalid_needs" } });

    for (const id of [target, immediate]) {
      const claimed = await call(app, "POST", `/tasks/${id}/claim`, {});
      expect(claimed.status).toBe(200);
      const {
        claim: { epoch, token },
      } = (await claimed.json()) as OutputOf<typeof claimTask>;
      expect((await call(app, "POST", `/tasks/${id}/complete`, { epoch, token })).status).toBe(200);
    }
    await board.write(async (writer) => {
      expect(await writer.walkTaskNeeds([immediate], target, "all")).toEqual([immediate]);
      expect(await writer.walkTaskNeeds([immediate], target, [["dev", "dev/", 1]])).toEqual([immediate]);
      const restricted = await measure(() =>
        writer.walkTaskNeeds([immediate], target, [
          [null, null, 1],
          ["dev", "dev/", 1],
          ["dev", null, 0],
        ]),
      );
      expect(restricted).toEqual({ result: [immediate, target], statements: 1, trips: 1 });
    });
  } finally {
    await app.close();
  }
});
