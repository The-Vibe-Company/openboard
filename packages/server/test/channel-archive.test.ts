import { expect, test } from "bun:test";
import type { createInvitation, createTask, listChannels, OutputOf } from "@openboard/contract";
import { isoTime } from "@openboard/core";
import { call, makeApp, NOW, PUBLIC_URL } from "./support/app.ts";
import { browserSession, makeBrowserApp } from "./support/browser-session.ts";
import { openStore } from "./support/drivers.ts";

const path = "dev";
const command = { path };
const archive = "/x/channels/archive";
const unarchive = "/x/channels/unarchive";

test("archive and unarchive are idempotent, exact, replayable and visible only in audit", async () => {
  const store = openStore(() => NOW);
  const app = makeApp({ store });
  const get = async (route: string) => (await call(app, "GET", route)).json();
  const set = async (route: string) => (await call(app, "POST", route, command)).json();
  try {
    expect(await get("/channels?archived=only")).toEqual({ channels: [], cursor: "0", next: null });
    expect((await call(app, "POST", "/channels", { path, private: true })).status).toBe(201);
    expect((await call(app, "POST", "/channels", { path: "dev/web" })).status).toBe(201);
    const grants = await get("/grants");
    const original = (await get("/channels")) as OutputOf<typeof listChannels>;
    const archivedAt = isoTime(NOW);
    const channel = { ...original.channels[0], archivedAt };
    const replies = await Promise.all([set(archive), set(archive)]);
    expect(replies).toEqual(
      expect.arrayContaining([
        { channel, archived: true },
        { channel, archived: false },
      ]),
    );
    const only = await get("/channels?archived=only");
    const head = String(Number(original.cursor) + 1);
    expect(only).toEqual({ channels: [channel], cursor: head, next: null });
    expect(await get("/channels?archived=include")).toMatchObject({ channels: [channel, original.channels[1]] });
    for (const filter of ["", "?archived=exclude"]) {
      expect(await get(`/channels${filter}`)).toEqual({ channels: [original.channels[1]], cursor: head, next: null });
    }
    expect(await get("/channels?prefix=dev&after=dev/web")).toEqual({ channels: [], cursor: head, next: null });
    expect(await get(`/events?all=true&after=${original.cursor}`)).toEqual({ events: [], cursor: head });

    const platform = store.platform();
    const keys = await platform.findBoard("local", "main");
    if (!keys) throw new Error("missing board");
    await platform.reprojectBoard(keys);
    expect(await get("/channels?archived=only")).toEqual(only);
    expect(await set(unarchive)).toEqual({ channel: original.channels[0], unarchived: true });
    expect(await set(unarchive)).toEqual({ channel: original.channels[0], unarchived: false });
    await platform.reprojectBoard(keys);
    expect(await get("/channels")).toEqual({ ...original, cursor: String(Number(head) + 1) });
    expect(await get("/grants")).toEqual(grants);
    expect(await get(`/x/audit?after=${original.cursor}`)).toMatchObject({
      events: [
        { type: "ob.channel.archived", payload: { path } },
        { type: "ob.channel.unarchived", payload: { path } },
      ],
    });
  } finally {
    await app.close();
  }
});

test("an archived channel rejects direct writes while leaving threads and keyed posts readable", async () => {
  const app = makeApp();
  const post = (route: string, body?: unknown) => call(app, "POST", route, body);
  try {
    const created = await post("/tasks", { channel: path, text: "root", id: "archive-fixture" });
    expect(created.status).toBe(201);
    const {
      task: { id },
    } = (await created.json()) as OutputOf<typeof createTask>;
    expect((await post(archive, command)).status).toBe(200);
    const task = `/tasks/${id}`;
    const message = `/messages/${id}`;
    const proof = { epoch: 1, token: "fixture" };
    const attempts = [
      ["/channels", command],
      ["/messages", { channel: path, text: "new" }],
      ["/messages", { re: id, text: "reply" }],
      [`${message}/edit`, { text: "edit" }],
      [`${message}/delete`, {}],
      [`${message}/reactions`, { emoji: "thumbsup" }],
      [`${message}/labels`, { set: { area: "api" } }],
      ["/tasks", { channel: path, text: "new" }],
      ["/tasks", { re: id }],
      ["/tasks/batch", { channel: path, tasks: [{ text: "new" }] }],
      [`${task}/claim`, {}],
      [`${task}/complete`, proof],
      [`${task}/fail`, { ...proof, reason: "failed" }],
      [`${task}/cancel`, { reason: "canceled" }],
      [`${task}/block`, { reason: "held" }],
      [`${task}/unblock`, {}],
      [`${task}/release`, proof],
      [`${task}/renew`, proof],
      [`${task}/reopen`, {}],
      [`${task}/assign`, { for: null }],
      [`${task}/needs`, { needs: [] }],
      ["/schedules", { channel: path, text: "later", in: "30s" }],
      ["/schedules", { re: id, text: "later", in: "30s" }],
    ] as const;
    for (const [route, body] of attempts) {
      const response = await post(route, body);
      expect(await response.json(), route).toMatchObject({
        error: { code: "channel_archived", next: [{ kind: "run", argv: ["ob", "channels", "unarchive", path] }] },
      });
      expect(response.status).toBe(409);
    }
    expect((await call(app, "GET", message)).status).toBe(200);
    expect((await call(app, "GET", "/posts/archive-fixture")).status).toBe(200);
    expect(await (await call(app, "GET", "/tasks?state=all")).json()).toMatchObject({ tasks: [] });
    expect(await (await call(app, "GET", "/tasks/counts")).json()).toMatchObject({ counts: { all: 0 } });
    expect(await (await post("/tasks/claim", { channel: path })).json()).toEqual({ task: null });
    expect((await post(unarchive, command)).status).toBe(200);
    expect((await post("/messages", { re: id, text: "resumed" })).status).toBe(201);
  } finally {
    await app.close();
  }
});

test("a member cannot probe channel existence, and an admin can manage the channel", async () => {
  const app = makeBrowserApp();
  const post = (route: string, body: unknown, headers: Record<string, string>) =>
    app.fetch(new Request(`${PUBLIC_URL}/api${route}`, { method: "POST", headers, body: JSON.stringify(body) }));
  try {
    const owner = await browserSession(app.fetch, "ada");
    const lin = await browserSession(app.fetch, "lin");
    expect((await post("/x/orgs", { slug: "acme", name: "Acme" }, owner.headers)).status).toBe(201);
    const link = await post("/x/orgs/acme/invitations", { role: "member" }, owner.headers);
    const { url } = (await link.json()) as OutputOf<typeof createInvitation>;
    expect(
      (await post("/x/invitations/accept", { token: new URL(url).pathname.split("/").at(-1) }, lin.headers)).status,
    ).toBe(200);
    expect((await post("/acme/main/channels", command, owner.headers)).status).toBe(201);
    const remove = "/x/channels/delete";
    for (const route of [archive, unarchive, remove]) {
      for (const path of ["dev", "unknown"]) {
        const refused = await post(`/acme/main${route}`, { path }, lin.headers);
        expect(refused.status).toBe(403);
        expect(await refused.json()).toMatchObject({ error: { code: "forbidden" } });
      }
    }
    const role = await post(`/x/orgs/acme/members/${lin.principal}/role`, { role: "admin" }, owner.headers);
    expect(role.status).toBe(200);
    expect((await post(`/acme/main${archive}`, { path: "unknown" }, lin.headers)).status).toBe(404);
    expect((await post(`/acme/main${archive}`, command, lin.headers)).status).toBe(200);
    expect((await post(`/acme/main${unarchive}`, command, lin.headers)).status).toBe(200);
    expect((await post(`/acme/main${remove}`, { path: "unknown" }, lin.headers)).status).toBe(404);
    expect((await post(`/acme/main${remove}`, command, lin.headers)).status).toBe(200);
  } finally {
    await app.close();
  }
});
