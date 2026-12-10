import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type { Client } from "@the-vibe-company/openboard";
import { boardKeys } from "./board-keys.ts";
import type { ThreadFilters, ThreadSummary } from "./board.ts";
import { browserClient } from "./client.ts";
import type { ThreadMessage } from "./thread.ts";

type Board = { org: string; board: string };
export type Task = NonNullable<ThreadMessage["task"]>;
export type TaskActor = Awaited<ReturnType<Client["listActors"]>>["actors"][number];
export const TERMINAL_TASK_STATES = ["completed", "failed", "canceled"] as const;
export type TerminalTaskState = (typeof TERMINAL_TASK_STATES)[number];

const pageSize = 50;
const ACTORS_STALE_MS = 5 * 60_000;

export function tasksQuery(board: Board, channel: string) {
  return infiniteQueryOptions({
    queryKey: ["board", board.org, board.board, "tasks", channel],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam, signal }) =>
      browserClient(window.location.origin, board).listTasks(
        { channel, after: pageParam, limit: pageSize },
        { signal },
      ),
    getNextPageParam: (page) => (page.tasks.length === pageSize ? page.cursor : undefined),
  });
}

export function channelTaskCountsQuery(board: Board, channel: string) {
  return queryOptions({
    queryKey: [...tasksQuery(board, channel).queryKey, "counts"] as const,
    queryFn: async ({ signal }) => {
      const { counts } = await browserClient(window.location.origin, board).countTasks({ channel }, { signal });
      return counts;
    },
  });
}

export function channelTerminalTasksQuery(board: Board, channel: string, state: TerminalTaskState) {
  return queryOptions({
    queryKey: [...tasksQuery(board, channel).queryKey, "terminal", state] as const,
    queryFn: ({ signal }) =>
      browserClient(window.location.origin, board).listTasks({ channel, state, latest: true, limit: 100 }, { signal }),
  });
}

export function actorsQuery(board: Board) {
  return queryOptions({
    queryKey: boardKeys.actors(board),
    staleTime: ACTORS_STALE_MS,
    queryFn: ({ signal }) => browserClient(window.location.origin, board).listActors({}, { signal }),
  });
}

const indexActors = ({ actors }: { actors: TaskActor[] }) => new Map(actors.map((actor) => [actor.id, actor]));

export function taskActorsQuery(board: Board, enabled: boolean) {
  return queryOptions({
    ...actorsQuery(board),
    enabled,
    select: indexActors,
  });
}

export function matchesTask({ message }: ThreadSummary, filters: ThreadFilters) {
  if (filters.text && !message.text.toLowerCase().includes(filters.text.toLowerCase())) return false;
  for (const filter of filters.label ?? []) {
    const equals = filter.indexOf("=");
    const key = equals < 0 ? filter : filter.slice(0, equals);
    const value = message.labels[key];
    const allowed = filter.slice(equals + 1).split("|");
    if (value === undefined || (equals >= 0 && !allowed.includes(value))) return false;
  }
  return true;
}
