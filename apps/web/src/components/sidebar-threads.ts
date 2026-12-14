import { type InfiniteData, type QueryClient, type QueryKey, useQueryClient } from "@tanstack/react-query";
import { useCallback, useRef, useSyncExternalStore } from "react";
import { boardKeys, type ThreadSummary } from "../api/board.ts";
import { threadQuery } from "../api/thread.ts";
import { markdownPreview } from "../markdown.ts";

type Board = { org: string; board: string };
type ThreadPage = { threads: readonly ThreadSummary[] };
type ThreadPages = InfiniteData<ThreadPage, string | undefined>;
export const MAX_SIDEBAR_THREADS = 5;
export type SidebarThread = { id: string; channel: string; preview: string; activityIndex: number };
export type SidebarThreadSnapshot = {
  byChannel: ReadonlyMap<string, readonly SidebarThread[]>;
  activeThreadId: string | undefined;
  activeChannel: string;
};

export const threadFoldKey = (path: string) => `threads:${path}`;
export const isThreadsCollapsed = (state: Readonly<Record<string, number | boolean>>, path: string) =>
  state[threadFoldKey(path)] === true;
export const sidebarThreadPreview = (m: Pick<ThreadSummary["message"], "text" | "mentions" | "attachments">) =>
  markdownPreview(m.text, m.mentions) || m.attachments?.[0]?.name.trim() || "Untitled";
export const isSidebarThreadUnread = (
  t: Pick<SidebarThread, "id" | "activityIndex">,
  lastSeen: number,
  activeId: string | undefined,
  suppress: boolean,
) => !suppress && t.id !== activeId && t.activityIndex > lastSeen;

function compareActivityDesc(a: ThreadSummary, b: ThreadSummary): number {
  const latest = (t: ThreadSummary) => t.last ?? t.message;
  const rank = (t: ThreadSummary) => (/^\d+$/.test(latest(t).id) ? BigInt(latest(t).id) : 0n);
  const diff = rank(b) - rank(a);
  if (diff !== 0n) return diff > 0n ? 1 : -1;
  const ts = (t: ThreadSummary) => Date.parse(latest(t).editedAt ?? latest(t).createdAt) || 0;
  return ts(b) - ts(a) || b.message.id.localeCompare(a.message.id);
}

export function selectSidebarThreads(data: { pages: readonly ThreadPage[] } | undefined, max = MAX_SIDEBAR_THREADS) {
  if (!data?.pages.length || max <= 0) return [];
  const deduped = new Map<string, ThreadSummary>();
  for (const page of data.pages) {
    for (const t of page.threads) {
      const prev = deduped.get(t.message.id);
      if (!prev || compareActivityDesc(t, prev) < 0) deduped.set(t.message.id, t);
    }
  }
  return [...deduped.values()]
    .filter(({ message }) => !message.deleted)
    .sort(compareActivityDesc)
    .slice(0, max)
    .map((t) => ({
      id: t.message.id,
      channel: t.message.channel,
      preview: sidebarThreadPreview(t.message),
      activityIndex: Number((t.last ?? t.message).id) || 0,
    }));
}

const isBoardKey = (k: QueryKey, { org, board }: Board, kind: string) =>
  k[0] === "board" && k[1] === org && k[2] === board && k[3] === kind;
export const isChannelThreadsQueryKey = (
  k: QueryKey,
  b: Board,
): k is readonly ["board", string, string, "threads", string] =>
  k.length === 5 && isBoardKey(k, b, "threads") && typeof k[4] === "string";

const channelQueries = (qc: QueryClient, board: Board) =>
  qc
    .getQueryCache()
    .findAll({ queryKey: boardKeys.threads(board) })
    .filter((q) => isChannelThreadsQueryKey(q.queryKey, board));

function mapChannelThreads(queries: ReturnType<typeof channelQueries>) {
  return new Map(
    queries
      .map((q) => [q.queryKey[4] as string, selectSidebarThreads(q.state.data as ThreadPages | undefined)] as const)
      .filter(([, threads]) => threads.length > 0),
  );
}

export const readCachedChannelThreads = (qc: QueryClient, board: Board) => mapChannelThreads(channelQueries(qc, board));

export function resolveHighlight(
  path: string,
  selected: string,
  activeId: string | undefined,
  threads: readonly SidebarThread[],
  collapsed: boolean,
) {
  if (path !== selected) return { highlightChannel: false, activeThreadId: undefined };
  return activeId && !collapsed && threads.some((t) => t.id === activeId)
    ? { highlightChannel: false, activeThreadId: activeId }
    : { highlightChannel: true, activeThreadId: undefined };
}

function resolveActive(
  qc: QueryClient,
  board: Board,
  byCh: ReadonlyMap<string, readonly SidebarThread[]>,
  id: string | undefined,
  selected: string,
) {
  if (!id) return { activeThreadId: undefined, activeChannel: selected };
  for (const hist of [false, true]) {
    const m = qc.getQueryData<{ message?: { id: string; channel: string } }>(
      threadQuery(board, id, hist).queryKey,
    )?.message;
    if (m) return { activeThreadId: m.id, activeChannel: m.channel };
  }
  for (const [ch, list] of byCh) if (list.some((t) => t.id === id)) return { activeThreadId: id, activeChannel: ch };
  return { activeThreadId: id, activeChannel: selected };
}

export function useSidebarThreads(board: Board, paramId: string | undefined, selected: string) {
  const qc = useQueryClient();
  const { org, board: slug } = board;
  const cache = useRef<{ key: string; refs: Map<string, unknown>; snapshot: SidebarThreadSnapshot } | null>(null);
  const subscribe = useCallback(
    (onChange: () => void) =>
      qc.getQueryCache().subscribe(({ query: { queryKey: k } }) => {
        const s = { org, board: slug };
        if (isChannelThreadsQueryKey(k, s) || (paramId && isBoardKey(k, s, "thread") && k[4] === paramId)) onChange();
      }),
    [qc, org, slug, paramId],
  );
  const getSnapshot = useCallback((): SidebarThreadSnapshot => {
    const scope = { org, board: slug };
    const key = `${org}/${slug}`;
    const queries = channelQueries(qc, scope);
    const prev = cache.current;
    const same =
      prev?.key === key &&
      prev.refs.size === queries.length &&
      queries.every(
        (q) => prev.refs.has(q.queryKey[4] as string) && prev.refs.get(q.queryKey[4] as string) === q.state.data,
      );
    const byChannel = same ? prev.snapshot.byChannel : mapChannelThreads(queries);
    const { activeThreadId, activeChannel } = resolveActive(qc, scope, byChannel, paramId, selected);
    if (same && prev.snapshot.activeThreadId === activeThreadId && prev.snapshot.activeChannel === activeChannel) {
      return prev.snapshot;
    }
    const refs = same ? prev.refs : new Map(queries.map((q) => [q.queryKey[4] as string, q.state.data]));
    const snapshot: SidebarThreadSnapshot = { byChannel, activeThreadId, activeChannel };
    cache.current = { key, refs, snapshot };
    return snapshot;
  }, [qc, org, slug, paramId, selected]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function patchCachedThreadPages<P extends { threads: ThreadSummary[] }, Param = unknown>(
  cached: InfiniteData<P, Param> | undefined,
  event: { type: string; message?: ThreadSummary["message"] },
): InfiniteData<P, Param> | undefined {
  const m = event.message;
  if (!cached?.pages[0] || !m) return cached;
  if (event.type === "message.posted" && m.re === null) {
    if (cached.pages.some((p) => p.threads.some((t) => t.message.id === m.id))) return cached;
    const [head, ...rest] = cached.pages;
    return {
      ...cached,
      pages: [{ ...head, threads: [{ message: m, replies: 0, last: null }, ...head.threads] }, ...rest],
    };
  }
  const patch = (t: ThreadSummary): ThreadSummary => {
    if (event.type === "message.posted" && m.re !== null && t.message.id === m.thread) {
      const lastId = t.last && /^\d+$/.test(t.last.id) ? BigInt(t.last.id) : 0n;
      if (/^\d+$/.test(m.id) && BigInt(m.id) <= lastId) return t;
      return { ...t, replies: t.replies + 1, last: m };
    }
    if (event.type === "message.edited" && m.re === null && t.message.id === m.id) return { ...t, message: m };
    if (event.type === "message.deleted" && m.re === null && t.message.id === m.id) {
      return { ...t, message: { ...t.message, deleted: true } };
    }
    return t;
  };
  const pages = cached.pages.map((p) => {
    const next = p.threads.map(patch);
    return next.every((t, i) => t === p.threads[i]) ? p : { ...p, threads: next };
  });
  return pages.some((p, i) => p !== cached.pages[i]) ? { ...cached, pages } : cached;
}
