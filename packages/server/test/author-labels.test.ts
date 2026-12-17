import { expect, test } from "bun:test";
import type { Message, ScheduleView } from "@openboard/contract";
import { BOARD_URL, call, makeApp } from "./support/app.ts";

async function connect(app: ReturnType<typeof makeApp>, name: string) {
  const response = await call(app, "POST", "/x/connections", {
    name,
    can: { "dev/": ["read", "post", "label"] },
    direct: true,
    profiles: ["fixer-*"],
  });
  expect(response.status).toBe(201);
  const { secret } = (await response.json()) as { secret: string };
  return (path: string, profile: string | null, body?: unknown) =>
    app.fetch(
      new Request(`${BOARD_URL}${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          authorization: `Bearer ${secret}`,
          ...(profile === null ? {} : { "x-board-profile": profile }),
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
    );
}

async function readMessage(response: Response, status = 200): Promise<Message> {
  expect(response.status).toBe(status);
  return ((await response.json()) as { message: Message }).message;
}

test("posts, replies, tasks, batches, and schedules accept board.author.* while refusing other board.* keys", async () => {
  const app = makeApp();
  try {
    const root = await readMessage(
      await call(app, "POST", "/messages", {
        channel: "dev",
        text: "root",
        labels: { "board.author.wake": "none", status: "open" },
      }),
      201,
    );
    expect(root.labels).toEqual({ "board.author.wake": "none", status: "open" });

    const reply = await readMessage(
      await call(app, "POST", "/messages", {
        re: root.id,
        text: "reply",
        labels: { "board.author.source": "cli" },
      }),
      201,
    );
    expect(reply.labels).toEqual({ "board.author.source": "cli" });

    const taskRes = await call(app, "POST", "/tasks", {
      channel: "dev",
      text: "task",
      labels: { "board.author.wake": "none" },
    });
    expect(taskRes.status).toBe(201);
    const { task } = (await taskRes.json()) as { task: Message };
    expect(task.labels).toEqual({ "board.task": "ready", "board.author.wake": "none" });

    const batchRes = await call(app, "POST", "/tasks/batch", {
      channel: "dev",
      tasks: [{ text: "batch item", labels: { "board.author.batch": "yes" } }],
    });
    expect(batchRes.status).toBe(201);
    const { tasks } = (await batchRes.json()) as { tasks: Message[] };
    expect(tasks[0]?.labels).toEqual({ "board.task": "ready", "board.author.batch": "yes" });

    const schedRes = await call(app, "POST", "/schedules", {
      channel: "dev",
      text: "later",
      in: "5m",
      labels: { "board.author.wake": "none" },
    });
    expect(schedRes.status).toBe(201);
    const { schedule } = (await schedRes.json()) as { schedule: ScheduleView };
    expect(schedule.labels).toEqual({ "board.author.wake": "none" });

    for (const key of ["board.task", "board.conformance", "board.own", "board.run", "board.author"]) {
      const postRefused = await call(app, "POST", "/messages", {
        channel: "dev",
        text: "bad",
        labels: { [key]: "1" },
      });
      expect(postRefused.status).toBe(400);
      expect(await postRefused.json()).toMatchObject({ error: { code: "reserved_label" } });

      const labelRefused = await call(app, "POST", `/messages/${root.id}/labels`, { set: { [key]: "1" } });
      expect(labelRefused.status).toBe(400);
      expect(await labelRefused.json()).toMatchObject({ error: { code: "reserved_label" } });
    }
  } finally {
    await app.close();
  }
});

test("only the author or its unprofiled principal can set or unset board.author.* labels", async () => {
  const app = makeApp();
  try {
    const connA = await connect(app, "agents-a");
    const connB = await connect(app, "agents-b");
    const byProfile = await readMessage(
      await connA("/messages", "fixer-1", {
        channel: "dev",
        text: "profile post",
        labels: { "board.author.wake": "none", status: "open" },
      }),
      201,
    );
    const byPrincipal = await readMessage(
      await connA("/messages", null, {
        channel: "dev",
        text: "principal post",
        labels: { "board.author.wake": "none" },
      }),
      201,
    );

    const allowed: [typeof connA, string, string | null, Record<string, unknown>][] = [
      [connA, byProfile.id, "fixer-1", { set: { "board.author.wake": "all" } }],
      [connA, byProfile.id, null, { set: { "board.author.mode": "strict" } }],
      [connA, byProfile.id, null, { unset: ["board.author.mode"] }],
      [connA, byPrincipal.id, null, { set: { "board.author.wake": "all" } }],
    ];
    for (const [send, id, profile, body] of allowed) {
      expect((await send(`/messages/${id}/labels`, profile, body)).status).toBe(200);
    }

    const beforeProfile = await readMessage(await connA(`/messages/${byProfile.id}`, null));
    const beforePrincipal = await readMessage(await connA(`/messages/${byPrincipal.id}`, null));
    const denied: [typeof connA, string, string | null, Record<string, unknown>][] = [
      [connA, byProfile.id, "fixer-2", { set: { "board.author.wake": "none" } }],
      [connA, byProfile.id, "fixer-2", { unset: ["board.author.wake"] }],
      [connB, byProfile.id, null, { set: { "board.author.wake": "none" } }],
      [connB, byProfile.id, null, { set: { status: "done", "board.author.wake": "none" } }],
      [connA, byProfile.id, "fixer-2", { set: { status: "done" }, unset: ["board.author.wake"] }],
      [connA, byPrincipal.id, "fixer-1", { set: { "board.author.wake": "none" } }],
    ];
    for (const [send, id, profile, body] of denied) {
      const response = await send(`/messages/${id}/labels`, profile, body);
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({
        error: { code: "forbidden", message: "only the author can change a message's labels under board.author." },
      });
    }
    expect(await readMessage(await connA(`/messages/${byProfile.id}`, null))).toEqual(beforeProfile);
    expect(await readMessage(await connA(`/messages/${byPrincipal.id}`, null))).toEqual(beforePrincipal);
    const afterDenied = await call(app, "GET", `/events?after=${beforePrincipal.version}`);
    expect(await afterDenied.json()).toEqual({ cursor: String(beforePrincipal.version), events: [] });

    const normalWrite = await connB(`/messages/${byProfile.id}/labels`, null, {
      set: { status: "done" },
      if: { "board.author.wake": "all" },
    });
    expect(normalWrite.status).toBe(200);
    expect((await readMessage(await connA(`/messages/${byProfile.id}`, null))).labels).toEqual({
      "board.author.wake": "all",
      status: "done",
    });
  } finally {
    await app.close();
  }
});

test("board.author.* ownership returns 403 before label_conflict and message_deleted, and filters work", async () => {
  const app = makeApp();
  try {
    const connA = await connect(app, "agents-a");
    const connB = await connect(app, "agents-b");
    const msg = await readMessage(
      await connA("/messages", "fixer-1", {
        channel: "dev",
        text: "filter target",
        labels: { "board.author.wake": "none" },
      }),
      201,
    );

    const taskRes = await call(app, "POST", "/tasks", {
      channel: "dev",
      text: "filter task",
      labels: { "board.author.wake": "none" },
    });
    expect(taskRes.status).toBe(201);
    const { task } = (await taskRes.json()) as { task: Message };

    const threadsRes = await call(app, "GET", "/threads?channel=dev&label=board.author.wake%3Dnone");
    expect(threadsRes.status).toBe(200);
    const { threads } = (await threadsRes.json()) as { threads: { message: Message }[] };
    expect(threads.map(({ message }) => message.id).sort()).toEqual([msg.id, task.id].sort());

    const tasksRes = await call(app, "GET", "/tasks?channel=dev&label=board.author.wake%3Dnone");
    expect(tasksRes.status).toBe(200);
    const { tasks } = (await tasksRes.json()) as { tasks: { message: Message }[] };
    expect(tasks.map(({ message }) => message.id)).toEqual([task.id]);

    const eventsRes = await call(app, "GET", "/events?after=0&label=board.author.wake%3Dnone");
    expect(eventsRes.status).toBe(200);
    const { events } = (await eventsRes.json()) as { events: { type: string; cursor: string }[] };
    expect(events).toContainEqual(expect.objectContaining({ type: "message.posted", cursor: msg.id }));

    const conflictAttempt = await connB(`/messages/${msg.id}/labels`, null, {
      set: { "board.author.wake": "all" },
      if: { "board.author.wake": "wrong" },
    });
    expect(conflictAttempt.status).toBe(403);
    expect(await conflictAttempt.json()).toMatchObject({ error: { code: "forbidden" } });

    expect((await connA(`/messages/${msg.id}/delete`, "fixer-1", {})).status).toBe(200);
    const deletedAttempt = await connB(`/messages/${msg.id}/labels`, null, {
      set: { "board.author.wake": "all" },
    });
    expect(deletedAttempt.status).toBe(403);
    expect(await deletedAttempt.json()).toMatchObject({ error: { code: "forbidden" } });
  } finally {
    await app.close();
  }
});
