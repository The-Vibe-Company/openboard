import { expect, test } from "bun:test";
import { call, makeApp } from "../support/app.ts";

const target = "chat:#incidents";
const draft = { channel: "dev", text: "x" };

test("POST /messages rejects the retired sync field without writing a message or event", async () => {
  const app = makeApp();
  try {
    for (const sync of [[], [target], [{ target, kind: "channel" }]]) {
      const response = await call(app, "POST", "/messages", { ...draft, sync });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: "invalid_request", message: "sync: Unexpected property" },
      });
    }
    const events = await call(app, "GET", "/events?after=0&all=true");
    expect(events.status).toBe(200);
    expect(await events.json()).toEqual({ events: [], cursor: "0" });
    const messages = await call(app, "GET", "/messages?channel=dev");
    expect(messages.status).toBe(200);
    expect(await messages.json()).toEqual({ messages: [], cursor: "0" });
  } finally {
    await app.close();
  }
});

test("a board-only post preserves noSync and has no sync targets", async () => {
  const app = makeApp();
  try {
    const posted = await call(app, "POST", "/messages", { ...draft, noSync: true });
    expect(posted.status).toBe(201);
    const { message } = (await posted.json()) as { message: { id: string } };
    expect(message).toMatchObject({ ...draft, noSync: true });

    const targets = await call(app, "GET", `/messages/${message.id}/sync`);
    expect(targets.status).toBe(200);
    expect(await targets.json()).toEqual({ targets: [] });
  } finally {
    await app.close();
  }
});
