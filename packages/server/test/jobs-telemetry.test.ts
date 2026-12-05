import { expect, test } from "bun:test";
import { BLOB_GC_JOB, type Jobs, SCHEDULE_SEND_JOB, TASK_EXPIRY_JOB, WEBHOOK_DELIVERY_JOB } from "@openboard/ports";
import { testScope } from "@openboard/ports/testkit";
import { type Deps, jsonLogger } from "../src/index.ts";
import { call, makeApp, NOW } from "./support/app.ts";
import { openStore } from "./support/drivers.ts";

function runner(transport?: (attempt: number) => Response) {
  let time = NOW;
  let attempt = 0;
  const now = () => time;
  const store = openStore(now);
  const lines: Record<string, unknown>[] = [];
  const wakes: Array<Parameters<Jobs["watch"]>[2]> = [];
  const webhookFetch: Deps["webhookFetch"] = async () => {
    time += 7;
    if (!transport) throw new Error("unexpected transport");
    return transport(++attempt);
  };
  const app = makeApp({
    store,
    now,
    instanceId: "telemetry",
    secretKey: new Uint8Array(32).fill(12),
    log: jsonLogger({ now, write: (line) => lines.push(JSON.parse(line)) }),
    schedule: () => () => {},
    watchJobs: (_kinds, _schedule, wake) => {
      wakes.push(wake);
      return () => {};
    },
    webhookFetch,
  });
  return {
    app,
    store,
    lines: () => lines.filter((line) => line.msg === "job completed" || line.msg === "job failed"),
    async run(at = time) {
      time = at;
      await Promise.all(wakes.map((wake) => wake()));
    },
    [Symbol.asyncDispose]: app.close,
  };
}

test("consumes no-op jobs quietly and times a failed job", async () => {
  await using f = runner();
  const keys = await f.store.platform().findBoard("local", "main");
  if (!keys) throw new Error("missing board");
  const board = f.store.board(testScope(keys));
  await board.write(async (writer) => {
    await writer.enqueue(BLOB_GC_JOB, NOW, { id: "missing" });
    await writer.enqueue(TASK_EXPIRY_JOB, NOW, { id: "1" });
    await writer.enqueue(SCHEDULE_SEND_JOB, NOW, { id: "s1", n: 0 });
    await writer.enqueue(TASK_EXPIRY_JOB, NOW, {});
  });
  await f.run();
  expect(f.lines()).toMatchObject([
    { level: "error", msg: "job failed", kind: TASK_EXPIRY_JOB, instanceId: "telemetry", ms: 0 },
  ]);
  const claim = await f.store.jobs.claim([BLOB_GC_JOB, TASK_EXPIRY_JOB, SCHEDULE_SEND_JOB], {
    instanceId: "observer",
    claimedAt: NOW,
  });
  expect(claim.job).toBeNull();
});

const url = "http://127.0.0.1:9000/private-receiver?key=fixture";
const text = "private message fixture";
const transportDetail = "private transport exception";

test.each([
  { status: 503, error: null, finalStatus: 204, level: "info", outcome: "done" },
  { status: null, error: "request_failed", finalStatus: 410, level: "error", outcome: "disabled" },
  { status: 503, error: null, finalStatus: 400, level: "error", outcome: "dead" },
])("logs retry and $outcome webhook attempts with safe fields and duration", async (scenario) => {
  await using f = runner((attempt) => {
    const status = attempt === 1 ? scenario.status : scenario.finalStatus;
    if (status === null) throw new Error(transportDetail);
    return new Response(null, { status });
  });
  const created = await call(f.app, "POST", "/x/webhooks", {
    name: "telemetry",
    url,
    filter: { tail: "dev", types: ["message.posted"] },
  });
  expect(created.status).toBe(201);
  const { secret } = (await created.json()) as { secret: string };
  expect(secret).toBeString();
  expect((await call(f.app, "POST", "/messages", { channel: "dev", text })).status).toBe(201);
  await f.run();
  await f.run(NOW + 10_007);

  const common = { msg: "job completed", kind: WEBHOOK_DELIVERY_JOB, instanceId: "telemetry", ms: 7 };
  expect(f.lines()).toMatchObject([
    {
      ...common,
      level: "warn",
      outcome: "retry",
      status: scenario.status,
      error: scenario.error,
      attempt: 1,
      retry: true,
    },
    {
      ...common,
      level: scenario.level,
      outcome: scenario.outcome,
      status: scenario.finalStatus,
      error: null,
      attempt: 2,
    },
  ]);
  const printed = JSON.stringify(f.lines());
  for (const value of [url, secret, text, transportDetail]) expect(printed).not.toContain(value);
});
