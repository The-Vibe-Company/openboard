import { expect, test } from "bun:test";
import type { ThreadSummary } from "../src/api/board.ts";
import { TERMINAL_TASK_STATES } from "../src/api/tasks.ts";
import { mergeTerminalTasks, TaskRow } from "../src/components/TaskList.tsx";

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

test("TaskRow displays board.author.* labels while hiding board.task", () => {
  const item = {
    message: {
      id: "42",
      text: "Check author labels",
      labels: {
        "board.task": "ready",
        "board.author.wake": "none",
        priority: "high",
      },
      task: { state: "ready", claim: null },
    },
    replies: 0,
  } as unknown as ThreadSummary;
  const row = TaskRow({ board: { org: "acme", board: "main" }, item });
  if (!row) throw new Error("expected a task row");
  const children = (row.props as { children: unknown[] }).children;
  const labelChips = (children[2] as Array<{ props: { className: string; children: string[] } }>).map((chip) => ({
    className: chip.props.className,
    text: chip.props.children.join(""),
  }));
  expect(labelChips).toEqual([
    { className: "channel-task-label", text: "board.author.wake=none" },
    { className: "channel-task-label", text: "priority=high" },
  ]);
});
