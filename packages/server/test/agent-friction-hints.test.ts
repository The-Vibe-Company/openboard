import { expect, test } from "bun:test";
import type { claimTask, createConnection, createTask, OutputOf, postMessage } from "@openboard/contract";
import { BOARD_URL, call, makeApp } from "./support/app.ts";

test("claim guidance distinguishes the current holder without exposing the proof or changing the claim", async () => {
  const app = makeApp();
  try {
    const creation = await call(app, "POST", "/tasks", { channel: "dev", text: "work" });
    const { task } = (await creation.json()) as OutputOf<typeof createTask>;
    const path = `/tasks/${task.id}/claim`;
    const initial = await call(app, "POST", path, { lease: 60 });
    expect(initial.status).toBe(200);
    const claimed = (await initial.json()) as OutputOf<typeof claimTask>;
    const { token, until } = claimed.claim;

    const self = await call(app, "POST", path);
    expect(self.status).toBe(409);
    const body = await self.text();
    expect(body).not.toContain(token);
    expect(JSON.parse(body)).toEqual({
      error: {
        code: "task_claimed",
        message: `#${task.id} is already claimed by you until ${until}.`,
        hint: `You already hold this claim. Run ob tasks renew ${task.id} to extend your lease, or pass your claim token to recover it.`,
        next: [{ kind: "run", argv: ["ob", "tasks", "renew", task.id] }],
      },
    });

    const connection = await call(app, "POST", "/x/connections", {
      name: "other-worker",
      direct: true,
      can: { dev: ["read", "post", "label"] },
    });
    expect(connection.status).toBe(201);
    const { secret } = (await connection.json()) as OutputOf<typeof createConnection>;
    const foreign = await app.fetch(
      new Request(`${BOARD_URL}${path}`, { method: "POST", headers: { authorization: `Bearer ${secret}` } }),
    );
    expect(foreign.status).toBe(409);
    expect(await foreign.json()).toEqual({
      error: { code: "task_claimed", message: `#${task.id} is claimed until ${until}.` },
    });

    const recovered = await call(app, "POST", path, { token, lease: 120 });
    expect(recovered.status).toBe(200);
    expect(await recovered.json()).toEqual(claimed);
  } finally {
    await app.close();
  }
});

test("a board cursor outside the thread is rejected with instructions for after", async () => {
  const app = makeApp();
  try {
    const root = await call(app, "POST", "/messages", { channel: "dev", text: "root" });
    const { message } = (await root.json()) as OutputOf<typeof postMessage>;
    await call(app, "POST", "/messages", { channel: "dev", text: "another root" });
    const path = `/messages/${message.id}`;
    const thread = await call(app, "GET", path);
    const { cursor } = (await thread.json()) as { cursor: string };
    const response = await call(app, "GET", `${path}?after=${cursor}`);
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: "invalid_request",
        message: "after: that ID isn't a message of this thread",
        hint: "Pass the thread root ID or a reply ID from this thread (not the board-wide cursor).",
      },
    });
  } finally {
    await app.close();
  }
});

test("oversized task text gets attachment and reply guidance", async () => {
  const app = makeApp();
  try {
    const response = await call(app, "POST", "/tasks", { channel: "dev", text: "x".repeat(10001) });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: {
        code: "invalid_request",
        message: expect.stringContaining("text:"),
        hint: "Text is limited to 10000 characters. Use --attach <file> (up to 4 MB) in a post or reply, or split the text into replies.",
      },
    });
  } finally {
    await app.close();
  }
});
