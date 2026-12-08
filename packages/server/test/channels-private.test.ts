import { expect, test } from "bun:test";
import type { CanInput, createConnection, createTask, listGrants, listTasks, OutputOf } from "@openboard/contract";
import { channels } from "@openboard/core";
import type { BoardScope } from "@openboard/ports";
import { testScope } from "@openboard/ports/testkit";
import { BOARD_URL, call, LOCAL_OWNER, makeApp, NOW } from "./support/app.ts";
import { openCountedStore, openStore, type TestStore } from "./support/drivers.ts";

async function direct(app: ReturnType<typeof makeApp>, name: string, can: CanInput) {
  const response = await call(app, "POST", "/x/connections", { name, can, direct: true, profiles: ["bot"] });
  expect(response.status).toBe(201);
  const { connection, secret } = (await response.json()) as OutputOf<typeof createConnection>;
  return {
    connection,
    send: (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
      app.fetch(
        new Request(`${BOARD_URL}${path}`, {
          method,
          headers: { authorization: `Bearer ${secret}`, "content-type": "application/json", ...headers },
          body: JSON.stringify(body),
        }),
      ),
  };
}

async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error: { code } });
}

async function seedChannels(store: TestStore, paths: string[]) {
  const keys = await store.platform().findBoard("local", "main");
  if (!keys) throw new Error("missing test board");
  await store.board(testScope(keys)).write(async (writer) => {
    const by = { actor: LOCAL_OWNER, principal: LOCAL_OWNER, profile: null };
    await writer.append(
      paths.flatMap(
        (path, index) =>
          channels.decideCreate({ head: writer.head + index, existing: null }, path, { by, now: NOW }).events,
      ),
    );
  });
}

test("private creation writes two grants once and admits the connection behind the creator's profile", async () => {
  const app = makeApp();
  try {
    const manager = await direct(app, "manager", { "*": "all" });
    const other = await direct(app, "other", { "*": ["read", "post"] });
    const path = "ops/secret";
    const body = { path, private: true };

    const created = await manager.send("POST", "/channels", body, { "x-board-profile": "bot" });
    expect(created.status).toBe(201);
    expect(await created.json()).toMatchObject({ created: true, channel: { path } });
    const { grants } = (await (await manager.send("GET", "/grants")).json()) as OutputOf<typeof listGrants>;
    expect(grants.slice(-2)).toMatchObject([
      { principals: [{ kind: "everyone" }], can: { [path]: [] } },
      { principals: [{ kind: "connection", connection: manager.connection.id }], can: { [path]: "all" } },
    ]);

    expect(await (await manager.send("POST", "/channels", body)).json()).toMatchObject({ created: false });
    expect(await (await manager.send("GET", "/grants")).json()).toEqual({ grants });
    expect((await manager.send("POST", "/messages", { channel: path, text: "private" })).status).toBe(201);
    expect((await manager.send("GET", `/messages?channel=${path}`)).status).toBe(200);
    await expectError(await other.send("GET", `/messages?channel=${path}`), 403, "forbidden");
    await expectError(await other.send("POST", "/messages", { channel: path, text: "private" }), 403, "forbidden");
    expect((await other.send("POST", "/messages", { channel: `${path}/child`, text: "public" })).status).toBe(201);
  } finally {
    await app.close();
  }
});

test("private creation requires manage at the exact path and in the request scope", async () => {
  const app = makeApp();
  try {
    const other = await direct(app, "other", { "*": ["read", "post"], "elsewhere/": "all" });
    const body = { path: "ops/refused", private: true };
    const manager = await direct(app, "manager", { "*": "all" });
    const beforeGrants = await (await call(app, "GET", "/grants")).json();
    const beforeChannels = await (await call(app, "GET", "/channels")).json();
    await expectError(await other.send("POST", "/channels", body), 403, "forbidden");
    await expectError(
      await manager.send("POST", "/channels", body, { "x-board-can": "*=read,post" }),
      403,
      "forbidden",
    );
    expect(await (await call(app, "GET", "/channels")).json()).toEqual(beforeChannels);
    expect(await (await call(app, "GET", "/grants")).json()).toEqual(beforeGrants);
  } finally {
    await app.close();
  }
});

test("private creation leaves an existing channel alone and refuses an exact grant conflict", async () => {
  const app = makeApp();
  try {
    const path = "ops/secret";
    await direct(app, "other", { [path]: ["read"] });
    const before = await (await call(app, "GET", "/channels")).json();
    await expectError(await call(app, "POST", "/channels", { path, private: true }), 409, "channel_granted");
    expect(await (await call(app, "GET", "/channels")).json()).toEqual(before);
    expect((await call(app, "POST", "/channels", { path })).status).toBe(201);
    expect(await (await call(app, "POST", "/channels", { path, private: true })).json()).toMatchObject({
      created: false,
    });
    expect((await call(app, "POST", "/channels", { path: "ops/owner", private: true })).status).toBe(201);
    expect(await (await call(app, "GET", "/grants")).json()).toMatchObject({
      grants: expect.arrayContaining([
        {
          id: expect.any(String),
          by: LOCAL_OWNER,
          at: expect.any(String),
          capped: false,
          principals: [{ kind: "user", userId: LOCAL_OWNER.slice("ob:user:".length), email: null }],
          can: { "ops/owner": "all" },
        },
      ]),
    });
  } finally {
    await app.close();
  }
});

test("a connection can create a private channel using its own exact manage grant", async () => {
  const app = makeApp();
  try {
    const path = "ops/secret";
    const manager = await direct(app, "manager", { [path]: "all" });
    const other = await direct(app, "other", { "ops/": ["read", "post"] });
    expect((await manager.send("POST", "/channels", { path, private: true })).status).toBe(201);
    expect((await manager.send("POST", "/messages", { channel: path, text: "private" })).status).toBe(201);
    await expectError(await other.send("GET", `/messages?channel=${path}`), 403, "forbidden");
  } finally {
    await app.close();
  }
});

test("board discovery pages over hidden channels and tasks without returning their paths or IDs", async () => {
  const { store, counter } = openCountedStore(() => NOW);
  const app = makeApp({ store });
  try {
    const member = await direct(app, "member", { "*": ["read"] });
    const denied = await direct(app, "writer", { "*": ["post"] });
    const hidden = "work/a-private";
    expect((await call(app, "POST", "/channels", { path: hidden, private: true })).status).toBe(201);
    const tasksByPath = new Map<string, string>();
    for (const channel of [hidden, "work/b-public", "work/c-public"]) {
      const response = await call(app, "POST", "/tasks", { channel, text: channel });
      expect(response.status).toBe(201);
      const { task } = (await response.json()) as OutputOf<typeof createTask>;
      tasksByPath.set(channel, task.id);
    }
    for (const channel of ["work/b-public", hidden]) {
      const response = await call(app, "POST", "/messages", { re: tasksByPath.get(channel), text: "reply" });
      expect(response.status).toBe(201);
    }

    const first = await member.send("GET", "/channels?prefix=work/&limit=1");
    expect(first.status).toBe(200);
    expect(await first.json()).toMatchObject({ channels: [{ path: "work/b-public" }], next: "work/b-public" });
    const second = await member.send("GET", "/channels?prefix=work/&limit=1&after=work/b-public");
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({ channels: [{ path: "work/c-public" }], next: null });

    const tasks = await member.send("GET", "/tasks?limit=1");
    expect(tasks.status).toBe(200);
    const firstTask = (await tasks.json()) as OutputOf<typeof listTasks>;
    expect(firstTask).toMatchObject({ tasks: [{ message: { channel: "work/b-public" } }] });
    const { cursor } = firstTask;
    expect(await (await member.send("GET", `/tasks?limit=1&after=${cursor}`)).json()).toMatchObject({
      tasks: [{ message: { channel: "work/c-public" } }],
    });
    await seedChannels(
      store,
      Array.from({ length: 48 }, (_, index) => `work/public-${index}`),
    );

    const latestStart = counter.statements;
    expect(await (await member.send("GET", "/tasks?latest=true&limit=1")).json()).toMatchObject({
      tasks: [{ message: { channel: "work/b-public" }, last: { text: "reply" } }],
    });
    expect(counter.statements - latestStart).toBeLessThan(20);
    const countStart = counter.statements;
    expect(await (await member.send("GET", "/tasks/counts")).json()).toMatchObject({
      counts: { all: 2, ready: 2 },
    });
    expect(counter.statements - countStart).toBeLessThan(20);
    for (const path of ["/channels", "/events", "/tasks", "/tasks/counts"]) {
      await expectError(await denied.send("GET", path), 403, "forbidden");
    }
    for (const path of ["/threads", "/tasks", "/tasks/counts", "/events"]) {
      await expectError(await member.send("GET", `${path}?channel=${hidden}`), 403, "forbidden");
    }
  } finally {
    await app.close();
  }
});

test("a small channel page uses a fixed read budget across a restricted archive", async () => {
  const { store, counter } = openCountedStore(() => NOW);
  const app = makeApp({ store });
  try {
    const member = await direct(app, "reader", { "work/current": ["read"], "work/next": ["read"] });
    const archived = Array.from({ length: 240 }, (_, index) => `work/archive/${index}`);
    await seedChannels(store, [...archived, "work/current", "work/next"]);

    const start = counter.statements;
    const response = await member.send("GET", "/channels?prefix=work/&limit=1");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ channels: [{ path: "work/current" }], next: "work/current" });
    expect(counter.statements - start).toBeLessThan(30);
  } finally {
    await app.close();
  }
});

test("an open board stream skips private creation and posts and follows public activity", async () => {
  const app = makeApp({ schedule: () => () => {} });
  try {
    const member = await direct(app, "member", { "*": ["read"] });
    const response = await member.send("GET", "/events?all=true", undefined, { accept: "text/event-stream" });
    expect(response.status).toBe(200);
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Expected an event stream");
    const frame = async () => new TextDecoder().decode((await reader.read()).value);
    try {
      expect(await frame()).toBe(": connected\n\n");
      await frame();
      const path = "ops/private";
      expect((await call(app, "POST", "/channels", { path, private: true })).status).toBe(201);
      expect(await frame()).toMatch(/^id: \d+\n\n$/);
      expect((await call(app, "POST", "/messages", { channel: path, text: "private text" })).status).toBe(201);
      expect(await frame()).toMatch(/^id: \d+\n\n$/);
      expect((await call(app, "POST", "/messages", { channel: "general", text: "public text" })).status).toBe(201);
      expect(await frame()).toContain("public text");
      for (const action of ["archive", "unarchive"]) {
        expect((await call(app, "POST", `/x/channels/${action}`, { path: "general" })).status).toBe(200);
        expect(await frame()).toMatch(/^id: \d+\n\n$/);
      }

      const replay = await member.send("GET", "/events?after=0&all=true");
      expect(replay.status).toBe(200);
      const payload = await replay.text();
      expect(payload).toContain("public text");
      expect(payload).not.toContain(path);
      expect(payload).not.toContain("private text");
      expect(payload).not.toContain("actor.seen");
      expect((await call(app, "POST", "/messages", { channel: path, text: "newest private text" })).status).toBe(201);
      const newest = await member.send("GET", "/events?last=1&all=true");
      expect(newest.status).toBe(200);
      expect(await newest.json()).toMatchObject({
        events: [{ type: "message.posted", message: { channel: "general", text: "public text" } }],
      });
      await expectError(
        await member.send("GET", `/events?channel=${path}`, undefined, { accept: "text/event-stream" }),
        403,
        "forbidden",
      );
    } finally {
      await reader.cancel();
    }
  } finally {
    await app.close();
  }
});

test("a direct connection can archive only where it can manage", async () => {
  const app = makeApp();
  try {
    const manager = await direct(app, "manager", { dev: ["manage"] });
    expect((await call(app, "POST", "/channels", { path: "dev" })).status).toBe(201);
    const archive = "/x/channels/archive";
    await expectError(await manager.send("POST", archive, { path: "dev/child" }), 403, "forbidden");
    expect((await manager.send("POST", archive, { path: "dev" })).status).toBe(200);
    expect((await manager.send("POST", "/x/channels/unarchive", { path: "dev" })).status).toBe(200);
  } finally {
    await app.close();
  }
});

test("channel deletion checks lockout against the whole grant revocation before changing private grants", async () => {
  const app = makeApp();
  try {
    const path = "dev/private";
    const manager = await direct(app, "manager", { [path]: "all" });
    const other = await direct(app, "other", { "dev/": "all" });
    expect((await manager.send("POST", "/channels", { path, private: true })).status).toBe(201);
    const active = await (await call(app, "GET", "/grants")).json();
    await expectError(await manager.send("POST", "/x/channels/delete", { path, force: true }), 409, "grant_lockout");
    expect(await (await call(app, "GET", "/grants")).json()).toEqual(active);
    expect((await call(app, "POST", "/x/channels/delete", { path })).status).toBe(200);
    // A different principal can now create the path privately with fresh grants.
    expect((await other.send("POST", "/channels", { path, private: true })).status).toBe(201);
  } finally {
    await app.close();
  }
});

test("an in-flight feed read cannot reveal the private history of a deleted incarnation", async () => {
  const backing = openStore(() => NOW);
  let between: (() => Promise<() => Promise<void>>) | undefined;
  const app = makeApp({
    store: {
      ...backing,
      board(scope: BoardScope) {
        const board = backing.board(scope);
        const read: typeof board.readEvents = async (...args) => {
          const onRead = between;
          between = undefined;
          const after = await onRead?.();
          const page = await board.readEvents(...args);
          await after?.();
          return page;
        };
        return new Proxy(board, {
          get: (target, method) => (method === "readEvents" ? read : Reflect.get(target, method)),
        });
      },
    },
  });
  try {
    const [instance] = app.instances;
    if (!instance) throw new Error("missing reader instance");
    const reader = await direct({ ...app, fetch: instance.fetch }, "reader", { "*": ["read"] });
    const path = "private";
    between = async () => {
      expect((await call(app, "POST", "/channels", { path, private: true })).status).toBe(201);
      expect((await call(app, "POST", "/messages", { channel: path, text: "old private message" })).status).toBe(201);
      return async () => {
        expect((await call(app, "POST", "/x/channels/delete", { path, force: true })).status).toBe(200);
      };
    };
    expect(await (await reader.send("GET", "/events?after=0")).json()).toMatchObject({ events: [] });
    expect((await call(app, "POST", "/messages", { channel: path, text: "fresh message" })).status).toBe(201);
    for (const query of ["after=0", `channel=${path}&last=10`]) {
      expect(await (await reader.send("GET", `/events?${query}`)).json()).toMatchObject({
        events: [{ type: "message.posted", message: { text: "fresh message" } }],
      });
    }
  } finally {
    await app.close();
  }
});

test("channel delete reports dependencies without revealing IDs in an unreadable channel", async () => {
  const app = makeApp();
  try {
    const path = "dev";
    const manager = await direct(app, "manager", { [path]: "all" });
    const root = await call(app, "POST", "/tasks", { channel: path, text: "root" });
    const { task } = (await root.json()) as OutputOf<typeof createTask>;
    expect((await call(app, "POST", "/channels", { path: "hidden", private: true })).status).toBe(201);
    const dependent = await call(app, "POST", "/tasks", { channel: "hidden", text: "private task", needs: [task.id] });
    expect(dependent.status).toBe(201);
    const refusal = await manager.send("POST", "/x/channels/delete", { path, force: true });
    expect(refusal.status).toBe(409);
    expect(await refusal.json()).toMatchObject({
      error: {
        code: "channel_has_dependents",
        hint: "Ask a board manager to remove dependencies from tasks in channels you cannot read.",
      },
    });
  } finally {
    await app.close();
  }
});

test("a board-wide thread read rechecks wildcard access after private channel creation", async () => {
  const backing = openStore(() => NOW);
  let beforeRead: (() => Promise<void>) | undefined;
  const app = makeApp({
    store: {
      ...backing,
      board(scope: BoardScope) {
        const board = backing.board(scope);
        const read: typeof board.listThreads = async (...args) => {
          const hook = beforeRead;
          beforeRead = undefined;
          await hook?.();
          return board.listThreads(...args);
        };
        return new Proxy(board, {
          get: (target, method) => (method === "listThreads" ? read : Reflect.get(target, method)),
        });
      },
    },
  });
  try {
    const reader = await direct(app, "reader", { "*": ["read"] });
    await call(app, "POST", "/messages", { channel: "dev", text: "public" });
    beforeRead = async () => {
      expect((await call(app, "POST", "/channels", { path: "private", private: true })).status).toBe(201);
      expect((await call(app, "POST", "/messages", { channel: "private", text: "private" })).status).toBe(201);
    };
    const response = await reader.send("GET", "/threads?limit=1");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      threads: [{ message: expect.objectContaining({ channel: "dev", text: "public" }), last: null, replies: 0 }],
      cursor: expect.any(String),
      older: null,
    });
  } finally {
    await app.close();
  }
});
