import { expect, test } from "bun:test";
import type { claimTask, createTask, OutputOf, Task } from "@openboard/contract";
import { BOARD_URL, call, LOCAL_OWNER, makeApp, OWNER } from "../support/app.ts";

const owner = { actor: LOCAL_OWNER, principal: LOCAL_OWNER, profile: null };
const lead = { actor: `${LOCAL_OWNER}+lead`, principal: LOCAL_OWNER, profile: "lead" };
const worker = `${LOCAL_OWNER}+worker`;
const other = `${LOCAL_OWNER}+other`;

type App = ReturnType<typeof makeApp>;

/** Sends one request as the local owner, or as one of its profiles. */
async function send(app: App, path: string, body?: object, profile?: string) {
  const headers: Record<string, string> = { authorization: `Bearer ${OWNER.token}` };
  if (profile) headers["x-board-profile"] = profile;
  const init: RequestInit = { method: body === undefined ? "GET" : "POST", headers };
  if (body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  const response = await app.fetch(new Request(`${BOARD_URL}${path}`, init));
  expect(response.status).toBeLessThan(300);
  return (await response.json()) as { task: { id: string; version: number; task: Task } } & OutputOf<typeof claimTask>;
}

const fields = ({ task }: { task: { task: Task } }) => ({
  assignedBy: task.task.assignedBy,
  needsBy: task.task.needsBy,
});

test("creation records who assigned a task and who set its needs, for single and batch tasks", async () => {
  const app = makeApp();
  try {
    const plain = await send(app, "/tasks", { channel: "dev", text: "plain" });
    expect(fields(plain)).toEqual({ assignedBy: owner, needsBy: null });
    const both = await send(
      app,
      "/tasks",
      { channel: "dev", text: "both", for: worker, needs: [plain.task.id] },
      "Lead",
    );
    expect(fields(both)).toEqual({ assignedBy: lead, needsBy: lead });
    const batch = (await call(app, "POST", "/tasks/batch", {
      channel: "dev",
      tasks: [
        { text: "a", key: "a", for: worker },
        { text: "b", needs: [{ key: "a" }] },
      ],
    }).then((response) => response.json())) as OutputOf<typeof createTask> & { tasks: { task: Task }[] };
    expect(batch.tasks.map(({ task }) => [task.assignedBy, task.needsBy])).toEqual([
      [owner, null],
      [owner, owner],
    ]);
  } finally {
    await app.close();
  }
});

test("assignment and needs changes track their last writer and every other transition keeps both", async () => {
  const app = makeApp();
  try {
    const first = await send(app, "/tasks", { channel: "dev", text: "first", claim: true });
    const second = await send(app, "/tasks", { channel: "dev", text: "second", claim: true });
    const task = await send(app, "/tasks", { channel: "dev", text: "dependant", for: worker, needs: [first.task.id] });
    const path = `/tasks/${task.task.id}`;
    expect(fields(task)).toEqual({ assignedBy: owner, needsBy: owner });

    expect(fields(await send(app, `${path}/assign`, { for: other }, "Lead"))).toMatchObject({ assignedBy: lead });
    expect(fields(await send(app, `${path}/assign`, { for: other }))).toMatchObject({ assignedBy: lead });
    const needs = [first.task.id, second.task.id];
    expect(fields(await send(app, `${path}/needs`, { needs }, "Lead"))).toMatchObject({ needsBy: lead });
    expect(fields(await send(app, `${path}/needs`, { needs: needs.toReversed() }))).toMatchObject({ needsBy: lead });
    const kept = { assignedBy: lead, needsBy: lead };

    for (const { task: done, claim } of [first, second]) {
      await send(app, `/tasks/${done.id}/complete`, { epoch: claim?.epoch, token: claim?.token });
    }
    const ready = await send(app, `/messages/${task.task.id}`);
    expect(ready).toMatchObject({ message: { task: { state: "ready", ...kept } } });
    const feed = (await send(app, `/events?after=0&re=${task.task.id}`)) as unknown as {
      events: { type: string; message: { task: Task } }[];
    };
    const readyEvent = feed.events.find(({ type }) => type === "task.ready");
    expect(readyEvent?.message.task).toMatchObject(kept);

    const claimed = await send(app, `${path}/claim`, {}, "Other");
    const proof = { epoch: claimed.claim.epoch, token: claimed.claim.token };
    const steps: [string, object, string?][] = [
      [`${path}/renew`, proof, "Other"],
      [`${path}/release`, proof, "Other"],
    ];
    for (const [step, body, profile] of steps) expect(fields(await send(app, step, body, profile))).toEqual(kept);
    const again = await send(app, `${path}/claim`, {}, "Other");
    const held = { epoch: again.claim.epoch, token: again.claim.token };
    expect(fields(await send(app, `${path}/block`, { ...held, reason: "Which one?" }, "Other"))).toEqual(kept);
    expect(fields(await send(app, `${path}/unblock`, {}))).toEqual(kept);
    const last = await send(app, `${path}/claim`, {}, "Other");
    const lastProof = { epoch: last.claim.epoch, token: last.claim.token };
    expect(fields(await send(app, `${path}/fail`, { ...lastProof, reason: "flaky" }, "Other"))).toEqual(kept);
    expect(fields(await send(app, `${path}/reopen`, {}))).toEqual(kept);
    expect(fields(await send(app, `${path}/cancel`, { reason: "obsolete" }))).toEqual(kept);

    const listed = (await send(app, "/tasks?state=canceled")) as unknown as { tasks: { message: { task: Task } }[] };
    expect(listed.tasks.map(({ message }) => message.task)).toEqual([expect.objectContaining(kept)]);
    const threads = (await send(app, "/threads?channel=dev")) as unknown as { threads: { message: { task: Task } }[] };
    expect(threads.threads.map(({ message }) => fields({ task: message }))).toContainEqual(kept);
  } finally {
    await app.close();
  }
});

test("returning a task to the pool records who returned it, no-op unassign keeps it, and clearing needs resets needsBy", async () => {
  const app = makeApp();
  try {
    const need = await send(app, "/tasks", { channel: "dev", text: "need" });
    const task = await send(app, "/tasks", { channel: "dev", text: "work", for: worker, needs: [need.task.id] });
    const path = `/tasks/${task.task.id}`;
    const returned = await send(app, `${path}/assign`, { for: null }, "Lead");
    expect(returned.task.task).toMatchObject({ for: null, assignedBy: lead, needsBy: owner });

    const thread = (await send(app, `/messages/${task.task.id}`)) as unknown as { message: { task: Task } };
    expect(thread.message.task).toMatchObject({ for: null, assignedBy: lead, needsBy: owner });

    const noop = await send(app, `${path}/assign`, { for: null });
    expect(noop.task.version).toBe(returned.task.version);
    expect(noop.task.task).toMatchObject({ for: null, assignedBy: lead, needsBy: owner });

    const cleared = await send(app, `${path}/needs`, { needs: [] }, "Lead");
    expect(cleared.task.task).toMatchObject({ state: "ready", for: null, assignedBy: lead, needs: [], needsBy: null });
  } finally {
    await app.close();
  }
});
