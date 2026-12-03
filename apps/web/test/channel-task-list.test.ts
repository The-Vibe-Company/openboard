import { expect, test } from "bun:test";
import type { ThreadSummary } from "../src/api/board.ts";
import { TERMINAL_TASK_STATES } from "../src/api/tasks.ts";
import { mergeTerminalTasks } from "../src/components/TaskList.tsx";

test.each(TERMINAL_TASK_STATES)("a zero %s count hides cached history immediately", (state) => {
  const cached = { message: { id: "10", version: 1 } } as ThreadSummary;
  const visible = { message: { id: "11", version: 2 } } as ThreadSummary;
  const other = state === "completed" ? "failed" : "completed";
  const buckets = {
    completed: undefined,
    failed: undefined,
    canceled: undefined,
    [state]: [cached],
    [other]: [visible],
  };
  const counts = { completed: 0, failed: 0, canceled: 0, [state]: 1, [other]: 1 };

  expect(mergeTerminalTasks(counts, buckets)).toEqual([visible, cached]);
  expect(mergeTerminalTasks({ ...counts, [state]: 0 }, buckets)).toEqual([visible]);
});

test("terminal history falls back to fetched rows when the counts request fails", () => {
  const row = { message: { id: "10", version: 1 } } as ThreadSummary;
  const buckets = { completed: undefined, failed: [row], canceled: undefined };
  expect(mergeTerminalTasks(undefined, buckets)).toEqual([]);
  expect(mergeTerminalTasks(undefined, buckets, true)).toEqual([row]);
  expect(mergeTerminalTasks({ completed: 0, failed: 0, canceled: 0 }, buckets, true)).toEqual([]);
});
