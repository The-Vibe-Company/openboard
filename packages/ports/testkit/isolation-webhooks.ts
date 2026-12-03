import { expect } from "bun:test";
import type { Store } from "../src/index.ts";
import { type BoardWebhookWriter, WEBHOOK_DELIVERY_JOB } from "../src/webhooks/index.ts";
import { at, type StoreTenant } from "./isolation-seed.ts";
import { seedWebhook } from "./store/webhooks.test-suite.ts";

type WebhookCase = (a: StoreTenant, b: StoreTenant, store: Store) => Promise<unknown>;

export const webhookWriterCases: Record<keyof BoardWebhookWriter, WebhookCase> = {
  webhooks: async (a) => {
    expect(await a.board.write((writer) => writer.webhooks())).toEqual([]);
  },
  webhook: async (a, b) => {
    const [foreign] = await b.board.webhooks();
    if (!foreign) throw new Error("missing foreign webhook");
    expect(await a.board.write((writer) => writer.webhook(foreign.webhook.id))).toBeNull();
  },
  webhookDeliveries: async (a, b) => {
    const [foreign] = await b.board.webhooks();
    if (!foreign) throw new Error("missing foreign webhook");
    const id = foreign.webhook.id;
    expect((await b.board.webhookDeliveries(id, { limit: 1 })).deliveries).toHaveLength(1);
    expect(await a.board.write((writer) => writer.webhookDeliveries(id, { limit: 1 }))).toEqual({
      record: null,
      deliveries: [],
    });
  },
  webhookQuota: async (a) => expect(await a.board.write((writer) => writer.webhookQuota())).toBeNull(),
  storeWebhookSecret: (a) => seedWebhook(a.board, a.marker, a.actor),
  removeWebhookSecret: async (a, b) => {
    const [foreign] = await b.board.webhooks();
    if (!foreign) throw new Error("missing foreign webhook");
    await a.board.write((writer) => writer.removeWebhookSecret(foreign));
    expect(await b.board.webhook(foreign.webhook.id)).toEqual(foreign);
  },
  beginWebhookPing: async (a, b) => {
    const [foreign] = await b.board.webhooks();
    if (!foreign) throw new Error("missing foreign webhook");
    expect(await a.board.write((writer) => writer.beginWebhookPing(foreign, "foreign-ping", at))).toBeNull();
  },
  retryWebhookDelivery: async (a, b) => {
    const [foreign] = await b.board.webhooks();
    if (!foreign) throw new Error("missing foreign webhook");
    const { id } = foreign.webhook;
    const [delivery] = (await b.board.webhookDeliveries(id, { limit: 1 })).deliveries;
    if (!delivery) throw new Error("missing foreign delivery");
    expect(await a.board.write((writer) => writer.retryWebhookDelivery(id, delivery.id, at))).toBe("missing");
  },
  resumeWebhookDeliveries: async (a, b, store) => {
    const [foreign] = await b.board.webhooks();
    if (!foreign) throw new Error("missing foreign webhook");
    const { id } = foreign.webhook;
    const jobs = () => store.jobs.dueMetrics([WEBHOOK_DELIVERY_JOB], at);
    await a.board.write((writer) => writer.resumeWebhookDeliveries(id, at));
    expect(await jobs()).toMatchObject([{ count: 0 }]);
    await b.board.write((writer) => writer.resumeWebhookDeliveries(id, at));
    expect(await jobs()).toMatchObject([{ count: 1 }]);
  },
  webhookDeliveryChannels: async (a, b) => {
    const [foreign] = await b.board.webhooks();
    if (!foreign) throw new Error("missing foreign webhook");
    const id = foreign.webhook.id;
    expect(await b.board.write((writer) => writer.webhookDeliveryChannels(id))).toEqual(["dev"]);
    expect(await a.board.write((writer) => writer.webhookDeliveryChannels(id))).toEqual([]);
  },
  webhookSecret: async (a, b) => {
    const [foreign] = await b.board.webhooks();
    if (!foreign) throw new Error("missing foreign webhook");
    expect(await b.board.write((writer) => writer.webhookSecret(foreign))).not.toBeNull();
    expect(await a.board.write((writer) => writer.webhookSecret(foreign))).toBeNull();
  },
  beginWebhookAttempt: async (a) =>
    expect(await a.board.write((writer) => writer.beginWebhookAttempt("missing", "fixture", at))).toBeNull(),
  countRecentDeadWebhookDeliveries: async (a, b) => {
    const [foreign] = await b.board.webhooks();
    if (!foreign) throw new Error("missing foreign webhook");
    const id = foreign.webhook.id;
    expect(await b.board.write((writer) => writer.countRecentDeadWebhookDeliveries(id, at - 1))).toBe(1);
    expect(await a.board.write((writer) => writer.countRecentDeadWebhookDeliveries(id, at - 1))).toBe(0);
  },
  finishWebhookAttempt: (a) =>
    a.board.write((writer) =>
      writer.finishWebhookAttempt("missing", 1, { state: "dead", status: 400, error: null, now: at }),
    ),
};
