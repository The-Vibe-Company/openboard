import { infiniteQueryOptions, queryOptions } from "@tanstack/react-query";
import type { Client } from "@the-vibe-company/openboard";
import { type FormEvent, useEffect, useRef } from "react";
import type { ThreadSummary } from "../api/board.ts";
import {
  activeBoardTasksQuery,
  boardTaskCountsQuery,
  boardTasksQuery,
  STATE_FILTERS,
  type StateFilter,
} from "../api/board-tasks.ts";
import { browserClient } from "../api/client.ts";
import { Button, Input, Textarea } from "../ui/index.ts";

type Board = { org: string; board: string };
type ListInput = Parameters<Client["listTasks"]>[0];
export type TaskFacets = Pick<ListInput, "label" | "owner" | "for">;

function textFilter(value: unknown) {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function validateTaskSearch({
  state,
  label,
  owner,
  for: assignee,
}: Record<string, unknown>): TaskFacets & { state?: StateFilter } {
  // The router canonicalizes search before the route renders, including number-like label keys.
  const raw =
    typeof label === "number" && typeof window !== "undefined"
      ? new URLSearchParams(window.location.search).get("label")
      : null;
  const decoded = raw && Number(raw) === label ? raw : label;
  const labels = (Array.isArray(decoded) ? decoded : [decoded])
    .flatMap((value) =>
      value === null || ["string", "number", "boolean"].includes(typeof value) ? [String(value)] : [],
    )
    .filter(Boolean);
  return {
    state: STATE_FILTERS.find((item) => item === state),
    label: labels.length ? labels : undefined,
    owner: textFilter(owner),
    for: textFilter(assignee),
  };
}

export function hasTaskFacets(facets: TaskFacets) {
  return Boolean(facets.label?.length || facets.owner || facets.for);
}

export function TaskFacetForm({ facets, onApply }: { facets: TaskFacets; onApply: (facets: TaskFacets) => void }) {
  const form = useRef<HTMLFormElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: Reset the inputs to the new URL defaults after navigation.
  useEffect(() => form.current?.reset(), [facets]);

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const labels = String(fields.get("label") ?? "")
      .split(/\r?\n/)
      .filter((value) => value.trim());
    onApply({
      label: labels.length ? labels : undefined,
      owner: textFilter(fields.get("owner")),
      for: textFilter(fields.get("for")),
    });
  }
  return (
    <form ref={form} className="board-view-controls" aria-label="Task filters" onSubmit={apply}>
      <Textarea
        name="label"
        aria-label="Labels (one per line)"
        rows={2}
        placeholder="Labels (one per line)"
        defaultValue={facets.label?.join("\n") ?? ""}
      />
      <Input name="owner" aria-label="Owner" placeholder="Owner" defaultValue={facets.owner ?? ""} />
      <Input name="for" aria-label="Assignee" placeholder="Assignee" defaultValue={facets.for ?? ""} />
      <Button type="submit" size="small">
        Apply filters
      </Button>
    </form>
  );
}

const pageSize = 100;

function readPage(board: Board, input: ListInput, signal: AbortSignal) {
  return browserClient(window.location.origin, board).listTasks({ limit: pageSize, ...input }, { signal });
}

export function facetTasksQuery(
  board: Board,
  channel: string,
  state: StateFilter,
  facets: TaskFacets,
  recent: boolean,
) {
  const options = boardTasksQuery(board, channel, state, recent);
  const filtered = hasTaskFacets(facets);
  const input = { ...facets, channel: channel || undefined, state };
  return infiniteQueryOptions({
    queryKey: filtered ? [...options.queryKey, facets] : options.queryKey,
    initialPageParam: options.initialPageParam,
    queryFn: async ({ pageParam, signal }) => {
      const page = await readPage(board, { ...input, after: pageParam }, signal);
      const tail =
        recent && pageParam === undefined && page.tasks.length === pageSize
          ? (await readPage(board, { ...input, latest: true }, signal)).tasks
          : [];
      return { ...page, recent: tail };
    },
    getNextPageParam: (page) => (page.tasks.length === pageSize ? page.cursor : undefined),
  });
}

async function scanTasks(board: Board, input: ListInput, signal: AbortSignal, visit: (item: ThreadSummary) => void) {
  let after: string | undefined;
  do {
    const page = await readPage(board, { ...input, after }, signal);
    page.tasks.forEach(visit);
    after = page.tasks.length === pageSize ? page.cursor : undefined;
  } while (after !== undefined);
}

export function activeFacetTasksQuery(board: Board, channel: string, facets: TaskFacets) {
  const options = activeBoardTasksQuery(board, channel);
  const filtered = hasTaskFacets(facets);
  return queryOptions({
    queryKey: filtered ? [...options.queryKey, facets] : options.queryKey,
    queryFn: async ({ signal }) => {
      const tasks: ThreadSummary[] = [];
      await scanTasks(board, { ...facets, channel: channel || undefined, state: "open" }, signal, (item) =>
        tasks.push(item),
      );
      return tasks;
    },
  });
}

export function facetTaskCountsQuery(board: Board, channel: string, facets: TaskFacets) {
  const options = boardTaskCountsQuery(board, channel);
  const filtered = hasTaskFacets(facets);
  return queryOptions<Record<StateFilter, number>>({
    queryKey: filtered ? [...options.queryKey, facets] : options.queryKey,
    queryFn: async ({ signal }) => {
      const input = { channel: channel || undefined };
      if (!filtered) return (await browserClient(window.location.origin, board).countTasks(input, { signal })).counts;
      const counts = Object.fromEntries(STATE_FILTERS.map((state) => [state, 0])) as Record<StateFilter, number>;
      await scanTasks(board, { ...facets, channel: channel || undefined, state: "all" }, signal, ({ message }) => {
        const state = message.task?.state;
        if (!state) return;
        counts[state]++;
        counts.all++;
        if (state === "waiting" || state === "ready" || state === "claimed" || state === "blocked") counts.open++;
      });
      return counts;
    },
  });
}
