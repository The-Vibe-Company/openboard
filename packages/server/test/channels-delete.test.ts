import { expect, test } from "bun:test";
import type { createConnection, OutputOf } from "@openboard/contract";
import { BOARD_URL, call, makeApp } from "./support/app.ts";

type App = ReturnType<typeof makeApp>;

async function post(app: App, channel: string): Promise<string> {
  const posted = await call(app, "POST", "/messages", { channel, text: "hello" });
  expect(posted.status).toBe(201);
  return ((await posted.json()) as { message: { id: string } }).message.id;
}

async function paths(app: App): Promise<string[]> {
  const { channels } = (await (await call(app, "GET", "/channels")).json()) as { channels: { path: string }[] };
  return channels.map(({ path }) => path);
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error: { code } });
}

test("POST /x/channels/delete removes a channel holding only tombstones and tells live readers", async () => {
  const app = makeApp();
  try {
    await post(app, "dev");
    const id = await post(app, "28159");
    expect((await call(app, "POST", `/messages/${id}/delete`, {})).status).toBe(200);
    const deleted = await call(app, "POST", "/x/channels/delete", { path: "28159" });
    expect(deleted.status).toBe(200);
    expect(await deleted.json()).toEqual({ path: "28159" });
    expect(await paths(app)).toEqual(["dev"]);
    const { events } = (await (await call(app, "GET", "/events?all=true&last=1")).json()) as {
      events: { type: string; payload: unknown }[];
    };
    expect(events).toMatchObject([{ type: "ob.channel.deleted", payload: { channel: "28159" } }]);
    expect(await (await call(app, "GET", `/messages/${id}`)).json()).toMatchObject({
      message: { channel: "28159", deleted: true },
    });
    await expectError(await call(app, "POST", "/x/channels/delete", { path: "28159" }), 404, "channel_not_found");
  } finally {
    await app.close();
  }
});

test("POST /x/channels/delete keeps a channel with a live message or a channel below it", async () => {
  const app = makeApp();
  try {
    await post(app, "ops");
    await post(app, "dev/web");
    const id = await post(app, "dev");
    expect((await call(app, "POST", `/messages/${id}/delete`, {})).status).toBe(200);
    await expectError(await call(app, "POST", "/x/channels/delete", { path: "ops" }), 409, "channel_not_empty");
    await expectError(await call(app, "POST", "/x/channels/delete", { path: "dev" }), 409, "channel_not_empty");
    expect(await paths(app)).toEqual(["dev", "dev/web", "ops"]);
  } finally {
    await app.close();
  }
});

test("POST /x/channels/delete needs manage at the path", async () => {
  const app = makeApp();
  try {
    const id = await post(app, "spill");
    expect((await call(app, "POST", `/messages/${id}/delete`, {})).status).toBe(200);
    const created = await call(app, "POST", "/x/connections", {
      name: "poster",
      can: { "*": ["read", "post"] },
      direct: true,
      profiles: ["bot"],
    });
    const { secret } = (await created.json()) as OutputOf<typeof createConnection>;
    const refused = await app.fetch(
      new Request(`${BOARD_URL}/x/channels/delete`, {
        method: "POST",
        headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" },
        body: JSON.stringify({ path: "spill" }),
      }),
    );
    await expectError(refused, 403, "forbidden");
    expect(await paths(app)).toEqual(["spill"]);
  } finally {
    await app.close();
  }
});
