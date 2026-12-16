import { expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Message, Task } from "@openboard/contract";
import { decideAssignTask, decideCreateTask } from "@openboard/core";
import type { BoardView } from "@openboard/ports";
import { testScope } from "@openboard/ports/testkit";
import { sqliteDriver } from "../src/index.ts";

const by = { actor: "local+lead", principal: "local", profile: "lead" };
const admin = { actor: "local+admin", principal: "local", profile: "admin" };

/** Every task view a board answers for its tasks: message, thread, thread list, task list, task root and feed. */
async function taskViews(board: BoardView, ids: readonly number[]) {
  const views: Task[] = [];
  const add = (message: Message | null | undefined) => {
    if (message?.task) views.push(message.task);
  };
  for (const id of ids) {
    add((await board.thread(id))?.message);
    add(await board.write((writer) => writer.taskRoot(id)));
    add(await board.write((writer) => writer.message(id)));
  }
  for (const { message } of (await board.listThreads("dev")).threads) add(message);
  for (const { message } of (await board.listTasks({ states: ["ready", "waiting"], limit: 10 })).tasks) add(message);
  for (const event of (await board.readEvents(0)).events) {
    if ("payload" in event && event.payload && "view" in event.payload) add(event.payload.view as Message);
    if ("current" in event) add(event.current);
  }
  for (const event of (await board.readEvents(0, { last: 10 })).events) if ("current" in event) add(event.current);
  return views;
}

async function seedTasks(board: BoardView) {
  const create = (input: { for?: string }, needs?: { ids: number[]; waitingOn: number }) =>
    board.write(async (writer) => {
      const { events, task } = decideCreateTask(
        { head: writer.head },
        { channel: "dev", text: "work", ...input },
        { by, now: 0, needs },
      );
      await writer.append(events);
      return Number(task.id);
    });
  const prerequisite = await create({ for: "local+worker" });
  const dependant = await create({}, { ids: [prerequisite], waitingOn: 1 });
  const returned = await create({ for: "local+worker" });
  await board.write(async (writer) => {
    const target = await writer.message(returned);
    const { events } = decideAssignTask(
      { head: writer.head, actor: writer.actor, target },
      { id: String(returned), for: null },
      { by: admin, now: 1 },
      ["manage"],
    );
    await writer.append(events);
  });
  return [prerequisite, dependant, returned] as const;
}

test("task views keep assignedBy and needsBy through reprojection, and legacy views read them as null", async () => {
  const dir = mkdtempSync("openboard-task-authors-");
  try {
    const store = sqliteDriver({ dir, scheduleSnapshot: () => () => {} }, () => 0);
    try {
      const platform = store.platform();
      const keys = await platform.findBoard("local", "main");
      if (!keys) throw new Error("Missing board");
      const board = store.board(testScope(keys));
      const [prerequisite, dependant, returned] = await seedTasks(board);
      const ids = [prerequisite, dependant, returned];

      const fresh = await taskViews(board, ids);
      expect(fresh.length).toBeGreaterThan(12);
      expect((await board.thread(prerequisite))?.message.task).toMatchObject({
        for: "local+worker",
        assignedBy: by,
        needsBy: null,
      });
      expect((await board.thread(dependant))?.message.task).toMatchObject({
        for: null,
        assignedBy: by,
        needsBy: by,
      });
      expect((await board.thread(returned))?.message.task).toMatchObject({
        for: null,
        assignedBy: admin,
        needsBy: null,
      });

      expect(await platform.reprojectBoard(keys)).toMatchObject({ projection: 1 });
      expect(await taskViews(board, ids)).toEqual(fresh);

      using db = new Database(join(dir, "board.db"));
      db.run("UPDATE messages SET view = json_remove(view, '$.task.assignedBy', '$.task.needsBy')");
      db.run("UPDATE events SET payload = json_remove(payload, '$.view.task.assignedBy', '$.view.task.needsBy')");
      const legacy = await taskViews(board, ids);
      expect(legacy).toHaveLength(fresh.length);
      for (const task of legacy) expect(task).toMatchObject({ assignedBy: null, needsBy: null });
    } finally {
      await store.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
