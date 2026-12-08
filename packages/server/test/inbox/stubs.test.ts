import { afterAll, expect, test } from "bun:test";
import { seed } from "../isolation/seed.ts";

const seeded = await seed();
const { a } = seeded;
afterAll(async () => {
  await seeded.app.close();
  await seeded.store.close();
});

const id = String(a.ids.message);
const routes = [
  ["GET", "/me/inbox?unread=true&limit=10"],
  ["GET", "/me/inbox/events?after=1&wait=25"],
  ["POST", "/me/inbox", { id }],
  ["POST", "/me/inbox/remove", { id }],
  ["POST", "/me/inbox/read", { id, unread: true }],
  ["POST", "/me/inbox/snooze", { id, until: null }],
  ["POST", "/me/inbox/follow", { channel: "dev" }],
  ["POST", "/me/inbox/unfollow", { thread: id }],
  ["GET", "/me/inbox/follows?limit=10"],
] as const;

for (const [method, route, body] of routes) {
  test(`${method} ${route} answers 501 no_inbox`, async () => {
    const response = await seeded.send(method, `/api/${a.org}/${a.board}${route}`, a.session, body);
    expect(response.status).toBe(501);
    expect(await response.json()).toEqual({
      error: { code: "no_inbox", message: "this board keeps no inboxes" },
    });
  });
}
