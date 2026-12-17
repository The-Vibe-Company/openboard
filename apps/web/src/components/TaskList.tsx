import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useMemo, useState } from "react";
import type { ThreadFilters, ThreadSummary } from "../api/board.ts";
import {
  channelTaskCountsQuery,
  channelTerminalTasksQuery,
  matchesTask,
  type TaskActor,
  type TerminalTaskState,
  taskActorsQuery,
  tasksQuery,
  TERMINAL_TASK_STATES,
} from "../api/tasks.ts";
import { markdownPreview } from "../markdown.ts";
import { TaskStateBadge } from "./TaskState.tsx";
import "./TaskList.css";
import "../routes/$org/$board/tasks.css";

const INITIAL_DONE = 8;
const DONE_INCREMENT = 15;

type Board = { org: string; board: string };

export function mergeTerminalTasks(
  counts: Record<TerminalTaskState, number> | undefined,
  buckets: Record<TerminalTaskState, readonly ThreadSummary[] | undefined>,
  countsFailed = false,
) {
  if (!counts && !countsFailed) return [];
  const latest = new Map<string, ThreadSummary>();
  for (const state of TERMINAL_TASK_STATES) {
    if (counts?.[state] === 0) continue;
    for (const row of buckets[state] ?? []) {
      const prev = latest.get(row.message.id);
      if (!prev || prev.message.version < row.message.version) latest.set(row.message.id, row);
    }
  }
  return [...latest.values()].sort((a, b) => b.message.version - a.message.version);
}

export function useChannelTasks(board: Board, channel: string, filters?: ThreadFilters, includeDone = false) {
  const query = useInfiniteQuery(tasksQuery(board, channel));
  const counts = useQuery(channelTaskCountsQuery(board, channel));
  const terminal = (state: TerminalTaskState) => ({
    ...channelTerminalTasksQuery(board, channel, state),
    enabled: includeDone && (counts.data ? counts.data[state] > 0 : counts.isError),
  });
  const completed = useQuery(terminal("completed"));
  const failed = useQuery(terminal("failed"));
  const canceled = useQuery(terminal("canceled"));
  const open = useMemo(() => query.data?.pages.flatMap((page) => page.tasks) ?? [], [query.data]);
  const done = useMemo(() => {
    if (!includeDone) return [];
    return mergeTerminalTasks(
      counts.data,
      { completed: completed.data?.tasks, failed: failed.data?.tasks, canceled: canceled.data?.tasks },
      counts.isError,
    );
  }, [includeDone, counts.data, counts.isError, completed.data, failed.data, canceled.data]);
  const doneCount = counts.data ? counts.data.completed + counts.data.failed + counts.data.canceled : done.length;
  const visibleOpen = filters ? open.filter((row) => matchesTask(row, filters)) : open;
  const visibleDone = filters ? done.filter((row) => matchesTask(row, filters)) : done;
  const hasTasks = open.length + doneCount > 0;
  const count = query.hasNextPage ? `${open.length}+` : open.length;
  const ready = query.isSuccess && counts.isSuccess;
  return { open: visibleOpen, done: visibleDone, doneCount, count, hasTasks, query, ready };
}

type TaskListProps = {
  board: Board;
  query?: ReturnType<typeof useChannelTasks>["query"];
  tasks: ThreadSummary[];
  done?: boolean;
  manage?: () => void;
  children?: ReactNode;
};

export function TaskRow({
  board,
  item: { message, replies },
  done,
  actors,
}: {
  board: Board;
  item: ThreadSummary;
  done?: boolean;
  actors?: ReadonlyMap<string, TaskActor>;
}) {
  const task = message.task;
  if (!task) return null;
  const title = markdownPreview(message.text, message.mentions, actors) || `Thread #${message.id}`;
  const detail = done && markdownPreview(task.result || task.reason || "");
  const replyCount = `${replies} ${replies === 1 ? "reply" : "replies"}`;
  return (
    <li>
      <span className="channel-task-id">#{message.id}</span>
      <Link className="channel-task-link" to="/$org/$board/t/$id" params={{ ...board, id: message.id }} search={true}>
        {title}
      </Link>
      {Object.entries(message.labels)
        .filter(([key]) => key !== "board.task")
        .slice(0, 2)
        .map(([key, value]) => (
          <span className="channel-task-label" key={key}>
            {key}={value}
          </span>
        ))}
      <TaskStateBadge
        task={task}
        holder={task.claim ? actors?.get(task.claim.actor) : undefined}
        recordedState={message.labels["board.task"]}
      />
      {done && <small>{replyCount}</small>}
      {detail && <span className="channel-task-detail">{detail}</span>}
    </li>
  );
}

function TaskList({ board, query, tasks, done, manage, children }: TaskListProps) {
  const [limit, setLimit] = useState(INITIAL_DONE);
  const visible = done ? tasks.slice(0, limit) : tasks;
  const remaining = tasks.length - visible.length;
  const count = query?.hasNextPage ? `${tasks.length}+` : tasks.length;
  const title = done ? "Completed tasks" : "Open tasks";
  const needsActors = tasks.some(({ message }) => message.task?.claim || message.text.includes("@["));
  const { data: actors } = useQuery(taskActorsQuery(board, needsActors));

  return (
    <section className="channel-tasks" aria-label="Tasks">
      <div className="channel-tasks-header">
        <div className="channel-tasks-title">
          <h2>{title}</h2>
          <span className="channel-tasks-count">{count}</span>
        </div>
        {manage && (
          <button type="button" onClick={manage}>
            Manage tasks →
          </button>
        )}
      </div>
      {tasks.length > 0 && (
        <ol aria-label={title}>
          {visible.map((item) => (
            <TaskRow key={item.message.id} board={board} item={item} done={done} actors={actors} />
          ))}
        </ol>
      )}
      {done && (remaining > 0 || limit > INITIAL_DONE) && (
        <div className="channel-task-history">
          {remaining > 0 && (
            <button
              type="button"
              className="tasks-column-more"
              onClick={() => setLimit((current) => current + DONE_INCREMENT)}
            >
              Show more ({remaining} remaining)
            </button>
          )}
          {limit > INITIAL_DONE && (
            <button type="button" className="tasks-column-more" onClick={() => setLimit(INITIAL_DONE)}>
              Show less
            </button>
          )}
        </div>
      )}
      {query?.isError && <p role="alert">Could not load tasks.</p>}
      {query?.hasNextPage && (
        <button
          type="button"
          disabled={query.isFetchingNextPage}
          onClick={() => void query.fetchNextPage({ cancelRefetch: false })}
        >
          {query.isFetchingNextPage ? "Loading tasks…" : "Load more tasks"}
        </button>
      )}
      {children}
    </section>
  );
}

const taskOptions = ["Open", "Done", "All"] as const;
const taskStates = taskOptions.map((state) => [state, state] as const);
export type TaskFilter = (typeof taskOptions)[number];

export function channelTaskLists(
  board: Board,
  channel: string,
  tasks: ReturnType<typeof useChannelTasks>,
  filter: TaskFilter | undefined,
  select: (filter: TaskFilter) => void,
  manage: (filter: TaskFilter) => void,
) {
  const { open, done, doneCount, query } = tasks;
  const showOpen = filter ? filter !== "Done" : open.length > 0 || doneCount > 0 || query.isError;
  const manageTasks = filter ? undefined : () => manage("Open");
  const history = !filter && doneCount > 0 && (
    <div className="channel-task-history">
      ✓ {doneCount} completed in #{channel} ·{" "}
      <button type="button" onClick={() => manage("Done")}>
        View history →
      </button>
    </div>
  );
  return (
    <>
      {filter && channelPills("Task states", taskStates, filter, select)}
      {showOpen && (
        <TaskList board={board} tasks={open} query={query} manage={manageTasks}>
          {history}
        </TaskList>
      )}
      {filter && filter !== "Open" && (
        <TaskList key={JSON.stringify([board.org, board.board, channel])} board={board} tasks={done} done />
      )}
    </>
  );
}

export function channelPills<T extends string>(
  label: string,
  options: readonly (readonly [T, string])[],
  value: T,
  select: (value: T) => void,
) {
  return (
    <fieldset className="tasks-pills" aria-label={label}>
      {options.map(([key, text]) => (
        <button key={key} type="button" className="tasks-pill" aria-pressed={value === key} onClick={() => select(key)}>
          {text}
        </button>
      ))}
    </fieldset>
  );
}
