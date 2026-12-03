import type { Author } from "@openboard/contract";
import { summarize, time } from "../workloads/request";
import type { Event, Scope, Store } from "./seed";

const KIND = "bench-scale";
const ROLLUP = "usage-rollup";
const DAY = 86_400_000;
const RETENTION = 7 * DAY;
const BATCH = 1_000;

export async function seedBacklog(store: Store, scope: Scope, deliveries: number, at: number, by: Author) {
  const board = store.board(scope);
  const webhookId = "wh_scale";
  const webhook = {
    id: webhookId,
    name: "Scale fixture",
    url: "https://example.test",
    filter: { tail: "bench/" },
    signing: {},
    headers: {},
    body: null,
    enabled: false,
    disabledReason: null,
    createdAt: new Date(at).toISOString(),
  };
  const payload = { webhook, secretId: "fixture", directory: false };
  const expired = Math.floor(deliveries / 2);
  // Admit at most one seed batch per cutoff, even for a large --rows override.
  const cohorts = Math.min(expired, Math.max(10, Math.ceil(expired / BATCH)));
  const head = await board.write(async (writer) => {
    const event: Event = {
      id: writer.head + 1,
      type: "ob.webhook.created",
      at,
      actor: by.actor,
      principal: by.principal,
      channel: null,
      thread: null,
      message: null,
      visibility: 2,
      payload,
    };
    await writer.append([event]);
    // Ping rows exercise the same retention path as event deliveries without dispatching outbound HTTP.
    await writer.storeWebhookSecret(webhookId, payload.secretId, { keyVersion: 1, ciphertext: "fixture" }, at);
    return writer.head;
  });
  const record = await board.webhook(webhookId);
  if (!record) throw new Error("scale fixture webhook is missing");
  for (let start = 0; start < deliveries; start += BATCH) {
    await board.write(async (writer) => {
      for (let i = start; i < Math.min(start + BATCH, deliveries); i++) {
        const id = `scale-delivery-${i}`;
        const doneAt = at + (i < expired ? i % cohorts : cohorts);
        if (!(await writer.beginWebhookPing(record, id, at))) throw new Error("unable to seed webhook delivery");
        if (!(await writer.finishWebhookAttempt(id, 1, { now: doneAt, state: "done", status: 200, error: null }))) {
          throw new Error("unable to finish fixture webhook delivery");
        }
        await writer.enqueue(KIND, at, { index: i });
      }
    });
  }
  return { at, deliveries, cohorts, webhookId, scope, head };
}

export async function runBacklog(
  instance: { store: Store } & Parameters<typeof time>[0][number],
  { at, deliveries, cohorts, webhookId, scope }: Awaited<ReturnType<typeof seedBacklog>>,
) {
  const { store } = instance;
  const lease = { claimedAt: at + RETENTION, instanceId: "bench-scale" };
  // Retention protects delivery rows until usage is recorded. Drain all due fixture days before sampling.
  const org = store.org(scope as unknown as Parameters<Store["org"]>[0]);
  while (true) {
    const { job } = await store.jobs.claim([ROLLUP], lease);
    if (!job) break;
    if (
      job.orgId !== scope.orgId ||
      job.boardId !== scope.boardId ||
      !(await org.rollupUsage(job.boardId, job.id, lease, lease.claimedAt))
    ) {
      throw new Error("unable to roll up usage for the scale delivery fixture");
    }
  }
  const claims = [];
  for (let i = 0; i < Math.min(100, Math.ceil(deliveries / 2)); i++) {
    const { cost, result } = await time([instance], () => store.jobs.claim([KIND], lease));
    if (!result.job || result.job.boardId !== scope.boardId) throw new Error("scale job backlog is missing");
    claims.push(cost);
  }
  const sweeps = [];
  for (let i = 1; i <= cohorts; i++) {
    const { cost } = await time([instance], () => store.platform().sweepExpired(lease.claimedAt + i));
    sweeps.push(cost);
  }
  const { deliveries: remaining } = await store.board(scope).webhookDeliveries(webhookId, { limit: deliveries + 1 });
  if (remaining.length !== Math.ceil(deliveries / 2))
    throw new Error("scale retention did not remove the expired half");
  return [summarize("backlog", "claimJob", claims), summarize("backlog", "sweepExpired", sweeps)];
}
