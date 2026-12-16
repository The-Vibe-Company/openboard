import { describe, expect, test } from "bun:test";
import type { Author, Message } from "@openboard/contract";
import {
  decideAssignTask,
  decideClaimTask,
  decideCreateTask,
  decideMakeTask,
  decideSettlement,
  decideTaskBatch,
  effectiveTask,
  expireTask,
  storedMessage,
} from "../../src/index.ts";
import { decideTaskNeedsChange, taskForNeedsChange } from "../../src/tasks/needs.ts";

const now = 1_700_000_000_000;
const LEAD = { actor: "lead+triage", principal: "lead", profile: "triage" };
// A writer as the server may hand it over: extra fields never reach the task view.
const lead: Author = { ...LEAD, kind: "agent" } as Author;
const admin = { actor: "admin", principal: "admin", profile: null };
const create = (input: { for?: string | null } = {}, needs?: { ids: number[]; waitingOn: number }, head = 0) =>
  decideCreateTask({ head }, { channel: "dev", text: "work", ...input }, { by: lead, now, needs }).task;

describe("task creation records who assigned it and who set its needs", () => {
  test("a plain task records its maker as assignedBy and has no needsBy", () => {
    expect(create().task).toMatchObject({ for: null, assignedBy: LEAD, needs: [], needsBy: null });
  });

  test("for and needs record the writer as a clean author", () => {
    const task = create({ for: "lead+worker" }, { ids: [1], waitingOn: 1 }, 5).task;
    expect(task).toMatchObject({ state: "waiting", for: "lead+worker", needs: ["1"] });
    expect(task.assignedBy).toEqual(LEAD);
    expect(task.needsBy).toEqual(LEAD);
  });

  test("a task whose needs are all complete turns ready and keeps assignedBy and needsBy", () => {
    const { events, task } = decideCreateTask(
      { head: 5 },
      { channel: "dev", text: "work" },
      { by: lead, now, needs: { ids: [1], waitingOn: 0 } },
    );
    expect(events.map(({ type }) => type)).toEqual(["message.posted", "task.created", "task.ready"]);
    expect(task.task).toMatchObject({ state: "ready", needsBy: LEAD, assignedBy: LEAD });
  });

  test("making a thread a task records the same fields", () => {
    const root = { ...create(), task: undefined } as unknown as Message;
    const assigned = decideMakeTask({ head: 3, target: root }, root.id, { by: lead, now, for: "lead+worker" }).task;
    expect(assigned.task).toMatchObject({ for: "lead+worker", assignedBy: LEAD, needsBy: null });
    const pooled = decideMakeTask({ head: 3, target: root }, root.id, { by: lead, now }).task;
    expect(pooled.task).toMatchObject({ for: null, assignedBy: LEAD, needsBy: null });
  });

  test("each batch entry records its own for and needs", () => {
    const { tasks } = decideTaskBatch(
      { head: 0 },
      "dev",
      [
        { text: "a", key: "a", for: "lead+worker" },
        { text: "b", needs: [{ key: "a" }] },
      ],
      { by: lead, now, blind: false },
      [],
      () => true,
      [],
    );
    expect(tasks.map(({ task }) => [task.assignedBy, task.needsBy])).toEqual([
      [LEAD, null],
      [LEAD, LEAD],
    ]);
  });
});

describe("assignment", () => {
  const assign = (target: Message, input: string | null, by: Author = lead) =>
    decideAssignTask({ head: target.version, target }, { id: target.id, for: input }, { by, now }, ["manage"]);

  test("reassigning or returning a task to the pool sets assignedBy to the writer", () => {
    const first = assign(create(), "lead+worker").task;
    expect(first.task.assignedBy).toEqual(LEAD);
    const second = assign(first, "lead+other", admin).task;
    expect(second.task).toMatchObject({ for: "lead+other", assignedBy: admin });
    const pooled = assign(second, null, lead);
    expect(pooled.events.map(({ type }) => type)).toEqual(["task.assigned"]);
    expect(pooled.task.task).toMatchObject({ for: null, assignedBy: LEAD });
  });

  test("reassigning to the same actor or unassigning an open task writes nothing and keeps assignedBy", () => {
    const open = create();
    const stillOpen = assign(open, null, admin);
    expect(stillOpen.events).toEqual([]);
    expect(stillOpen.task.task.assignedBy).toEqual(LEAD);

    const first = assign(open, "lead+worker").task;
    const again = assign(first, "lead+worker", admin);
    expect(again.events).toEqual([]);
    expect(again.task.task.assignedBy).toEqual(LEAD);

    const returned = assign(first, null, admin).task;
    const returnedAgain = assign(returned, null, lead);
    expect(returnedAgain.events).toEqual([]);
    expect(returnedAgain.task.task.assignedBy).toEqual(admin);
  });
});

describe("needs changes", () => {
  const change = (target: Message, ids: number[], waitingOn: number, by: Author = lead) =>
    decideTaskNeedsChange(
      { head: target.version },
      taskForNeedsChange(target, target.id, by, ["manage"], now),
      { ids, waitingOn },
      { by, now },
    );

  test("setting, changing by a second actor, and clearing needs track needsBy", () => {
    const set = change(create({}, undefined, 10), [1, 2], 2).task;
    expect(set.task).toMatchObject({ state: "waiting", needsBy: LEAD });
    const changed = change(set, [1], 1, admin).task;
    expect(changed.task).toMatchObject({ needs: ["1"], needsBy: admin });
    const cleared = change(changed, [], 0, admin).task;
    expect(cleared.task).toMatchObject({ state: "ready", needs: [], needsBy: null });
  });

  test("the same needs in another order write nothing and keep needsBy", () => {
    const set = change(create({}, undefined, 10), [1, 2], 2).task;
    const same = change(set, [2, 1], 2, admin);
    expect(same.events).toEqual([]);
    expect(same.task.task.needsBy).toEqual(LEAD);
  });

  test("needs that are all complete make the task ready and keep needsBy", () => {
    const { events, task } = change(create({}, undefined, 10), [1], 0, admin);
    expect(events.map(({ type }) => type)).toEqual(["task.needs_changed", "task.ready"]);
    expect(task.task).toMatchObject({ state: "ready", needsBy: admin });
  });
});

test("completing a prerequisite readies a dependant that keeps needsBy and assignedBy", () => {
  const prerequisite = create();
  const dependant = create({ for: "lead+worker" }, { ids: [Number(prerequisite.id)], waitingOn: 1 }, 10);
  const claimed = decideClaimTask(
    { head: 20, target: prerequisite },
    { id: prerequisite.id, tokenHash: "test hash" },
    { by: admin, now },
  );
  const settled = decideSettlement(
    { head: 30, target: claimed.task, actor: null, proof: { tokenMatches: true, until: now + 1_000 } },
    { id: prerequisite.id, epoch: 1, result: null },
    { by: admin, now },
    { any: true, ready: [dependant] },
  );
  const ready = settled.events.at(-1);
  if (ready?.type !== "task.ready") throw new Error("expected task.ready");
  expect(ready.payload.view.task).toMatchObject({ state: "ready", needsBy: LEAD, assignedBy: LEAD });
  expect(settled.task.task).toMatchObject({ state: "completed", assignedBy: LEAD, needsBy: null });
});

test("claiming, expiring and completing a task keep needsBy and assignedBy", () => {
  const worker = { actor: "lead+worker", principal: "lead", profile: "worker" };
  const task = create({ for: worker.actor }, { ids: [1], waitingOn: 0 }, 5);
  const kept = { assignedBy: LEAD, needsBy: LEAD };
  expect(task.task).toMatchObject({ state: "ready", ...kept });
  const claim = () =>
    decideClaimTask({ head: 20, target: task }, { id: task.id, tokenHash: "test hash" }, { by: worker, now });
  expect(claim().task.task).toMatchObject({ state: "claimed", ...kept });
  expect(expireTask(30, claim().task, now + 86_400_000)?.payload.view.task).toMatchObject({ state: "ready", ...kept });
  const settled = decideSettlement(
    { head: 30, target: claim().task, actor: null, proof: { tokenMatches: true, until: now + 1_000 } },
    { id: task.id, epoch: 1, result: null },
    { by: worker, now },
  );
  expect(settled.task.task).toMatchObject({ state: "completed", ...kept });
});

test("a stored view keeps assignedBy when unassigned, and clears stale needsBy when needs are empty", () => {
  const assigned = create({ for: "lead+worker" }, { ids: [1], waitingOn: 1 }, 5);
  const stale = { ...assigned, task: { ...assigned.task, for: null, needs: [] } };
  expect(storedMessage(stale).task).toMatchObject({ for: null, assignedBy: LEAD, needsBy: null });
  expect(storedMessage(assigned)).toBe(assigned);
});

test("a task view stored without assignedBy and needsBy reads them as null", () => {
  for (const input of [{ for: "lead+worker" }, {}]) {
    const base = create(input);
    const { assignedBy: _a, needsBy: _n, ...legacy } = base.task;
    const stored = { ...base, task: legacy } as unknown as Message;
    expect(storedMessage(stored).task).toMatchObject({ for: input.for ?? null, assignedBy: null, needsBy: null });
    expect(effectiveTask(stored, now).task).toMatchObject({ assignedBy: null, needsBy: null });
  }
  const plain = { ...create(), task: undefined } as unknown as Message;
  expect(storedMessage(plain)).toBe(plain);
});
