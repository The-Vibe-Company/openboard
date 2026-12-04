import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type { BoardEvent, Client } from "@the-vibe-company/openboard";
import type { ThreadSummary } from "./board.ts";
import { boardKeys } from "./board-keys.ts";
import { browserClient } from "./client.ts";

type Board = { org: string; board: string };

export const STATE_FILTERS = [
  "open",
  "waiting",
  "ready",
  "claimed",
  "blocked",
  "completed",
  "failed",
  "canceled",
  "all",
] as const;
export type StateFilter = (typeof STATE_FILTERS)[number];
export type TaskFacets = Pick<Parameters<Client["countTasks"]>[0], "label" | "owner" | "for">;

export function hasTaskFacets(facets: TaskFacets) {
  return Boolean(facets.label?.length || facets.owner || facets.for);
}

export type ConcreteTaskState = Exclude<StateFilter, "open" | "all">;
const OPEN_STATES: readonly ConcreteTaskState[] = ["waiting", "ready", "claimed", "blocked"];
const EVENT_TASK_STATES: Readonly<Record<string, readonly ConcreteTaskState[]>> = {
  "task.claimed": ["ready", "claimed"],
  "task.released": ["ready", "claimed"],
  "task.expired": ["ready", "claimed", "blocked"],
  "task.ready": ["waiting", "ready"],
  "task.blocked": OPEN_STATES,
  "task.unblocked": ["waiting", "ready", "blocked"],
  "task.needs_changed": ["waiting", "ready", "blocked"],
  "task.completed": ["claimed", "completed"],
  "task.failed": ["claimed", "failed"],
  "task.canceled": [...OPEN_STATES, "failed", "canceled"],
  "task.reopened": ["failed", "ready", "waiting"],
};

/** Concrete task states a board event can enter or leave, used to scope Kanban and queue SSE invalidations. */
export function affectedTaskStates(event: BoardEvent): readonly ConcreteTaskState[] {
  const mapped = EVENT_TASK_STATES[event.type];
  if (mapped) return mapped;
  const current = "message" in event ? (event.message.task?.state as ConcreteTaskState | undefined) : undefined;
  if (current) return [current];
  if (event.type === "task.created") return ["waiting", "ready", "claimed"];
  if (event.type === "task.assigned") return OPEN_STATES;
  return [];
}

export function stateFilterMatches(filter: StateFilter, states: readonly ConcreteTaskState[]): boolean {
  if (filter === "all") return states.length > 0;
  if (filter === "open") return states.some((state) => OPEN_STATES.includes(state));
  return states.includes(filter);
}

export function matchesTaskChannel(channel: string, filter: string): boolean {
  if (!filter || channel === filter) return true;
  return filter.endsWith("/") && (channel === filter.slice(0, -1) || channel.startsWith(filter));
}

export function matchesBoardTaskKey(key: readonly unknown[], event: BoardEvent): boolean {
  if (key[3] !== "all-tasks" || !("message" in event) || !event.message) return false;
  const states = affectedTaskStates(event);
  if (states.length === 0) return false;
  const slot = key[4];
  if (slot === "claimed-agents") return stateFilterMatches("claimed", states);
  if (slot === "counts") return matchesTaskChannel(event.message.channel, typeof key[5] === "string" ? key[5] : "");
  if (typeof slot === "object" && slot !== null && "state" in slot) {
    const { state, channel } = slot as { state: StateFilter; channel?: string };
    return matchesTaskChannel(event.message.channel, channel ?? "") && stateFilterMatches(state, states);
  }
  return false;
}

const pageSize = 100;

export function boardTasksKey(board: Board, channel: string, state: StateFilter) {
  return [...boardKeys.allTasks(board), { state, channel: channel || undefined }] as const;
}

function taskPage(board: Board, channel: string, state: StateFilter, signal: AbortSignal, after?: string) {
  return browserClient(window.location.origin, board).listTasks(
    { state, channel: channel || undefined, after, limit: pageSize },
    { signal },
  );
}

export function boardTasksQuery(board: Board, channel: string, state: StateFilter, includeRecent = false) {
  return infiniteQueryOptions({
    queryKey: includeRecent
      ? [...boardTasksKey(board, channel, state), "kanban"]
      : boardTasksKey(board, channel, state),
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      const page = await taskPage(board, channel, state, signal, pageParam);
      if (!includeRecent || pageParam !== undefined || page.tasks.length < pageSize) return { ...page, recent: [] };
      const { tasks: recent } = await browserClient(window.location.origin, board).listTasks(
        { state, channel: channel || undefined, latest: true, limit: pageSize },
        { signal },
      );
      return { ...page, recent };
    },
    getNextPageParam: (page) => (page.tasks.length === pageSize ? page.cursor : undefined),
  });
}

export function activeBoardTasksQuery(board: Board, channel: string) {
  return queryOptions({
    queryKey: [...boardTasksKey(board, channel, "open"), "kanban"] as const,
    queryFn: async ({ signal }) => {
      const tasks: ThreadSummary[] = [];
      let after: string | undefined;
      do {
        const page = await taskPage(board, channel, "open", signal, after);
        tasks.push(...page.tasks);
        after = page.tasks.length === pageSize ? page.cursor : undefined;
      } while (after !== undefined);
      return tasks;
    },
  });
}

export function facetTaskCountsQuery(board: Board, channel: string, facets: TaskFacets) {
  const key = [...boardKeys.allTasks(board), "counts", channel] as const;
  return queryOptions({
    queryKey: hasTaskFacets(facets) ? [...key, facets] : key,
    queryFn: async ({ signal }) => {
      const { counts } = await browserClient(window.location.origin, board).countTasks(
        { ...facets, channel: channel || undefined },
        { signal },
      );
      return counts;
    },
  });
}
