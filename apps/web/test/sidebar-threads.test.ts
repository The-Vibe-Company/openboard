import { expect, test } from "bun:test";
import type { ThreadSummary } from "../src/api/board.ts";
import { threadsQuery } from "../src/api/board.ts";
import { lastSeenIndex } from "../src/components/channel-tree.ts";
import { ChannelThreads } from "../src/components/ChannelThreads.tsx";
import * as st from "../src/components/sidebar-threads.ts";
import { createWebQueryClient } from "../src/query-client.ts";

const board = { org: "acme", board: "main" };
type Msg = ThreadSummary["message"];
const base = { channel: "dev", re: null, createdAt: "2026-06-01T00:00:00Z", deleted: false, attachments: [] };
const msg = (id: string, over: Partial<Msg> = {}) => ({ ...base, id, text: `T${id}`, thread: id, ...over }) as Msg;
const thr = (id: string, over: Partial<Msg> = {}, lastId?: string): ThreadSummary => ({
  message: msg(id, over),
  replies: lastId ? 1 : 0,
  last: lastId ? msg(lastId, { re: id, thread: id, text: "Reply" }) : null,
});

test("sorts by activity, excludes deleted, deduplicates pages, and caps at 5", () => {
  const rest = ["3", "4", "5", "6", "7", "8"].map((id) => thr(id));
  const list = [thr("1", { text: "Bumped" }, "10"), thr("2", { deleted: true }), ...rest];
  const res = st.selectSidebarThreads({ pages: [{ threads: list }, { threads: [thr("2"), thr("1")] }] });
  expect(res).toHaveLength(st.MAX_SIDEBAR_THREADS);
  expect(res.map((t) => t.id)).toEqual(["1", "8", "7", "6", "5"]);
  expect(res[0]).toMatchObject({ id: "1", preview: "Bumped", activityIndex: 10 });
});

test("preview strips markdown, resolves mentions, and falls back to attachment or Untitled", () => {
  const mentions = [{ written: "@grace", actor: { id: "a2", handle: "grace", name: "Grace" }, candidates: [] }];
  const attachments = [{ id: "att_1", name: "notes.pdf", type: "application/pdf", size: 9 }];
  const samples = [
    msg("1", { text: "# **Ship** @[a2]\nMore", mentions }),
    msg("2", { text: "", attachments }),
    msg("3", { text: "```ts\nx\n```" }),
    msg("4", { text: "   " }),
  ];
  expect(samples.map(st.sidebarThreadPreview)).toEqual(["Ship @grace", "notes.pdf", "Untitled", "Untitled"]);
});

test("separates threads:path from fold:path and lastSeenIndex, and reads unfiltered cache only", () => {
  const state: Record<string, number | boolean> = { "teams/web": 42, "fold:teams/web": true };
  expect(st.threadFoldKey("teams/web")).toBe("threads:teams/web");
  expect(st.isThreadsCollapsed(state, "teams/web")).toBe(false);
  state[st.threadFoldKey("teams/web")] = true;
  expect(st.isThreadsCollapsed(state, "teams/web")).toBe(true);
  expect([state["fold:teams/web"], lastSeenIndex(state, "teams/web")]).toEqual([true, 42]);

  const qc = createWebQueryClient();
  const keys = [
    threadsQuery(board, "dev").queryKey,
    threadsQuery(board, "dev", { text: "q" }).queryKey,
    threadsQuery({ org: "acme", board: "other" }, "dev").queryKey,
  ] as const;
  expect(keys.map((k) => st.isChannelThreadsQueryKey(k, board))).toEqual([true, false, false]);
  const page = (id: string) => ({ pages: [{ threads: [thr(id)], cursor: id, older: null }], pageParams: [undefined] });
  qc.setQueryData(keys[0], page("5"));
  qc.setQueryData(keys[1], page("99"));
  qc.setQueryData(keys[2], page("88"));
  const cached = st.readCachedChannelThreads(qc, board);
  expect([[...cached.keys()], cached.get("dev")?.map((t) => t.id)]).toEqual([["dev"], ["5"]]);
});

test("resolves active thread vs collapsed channel highlight, unread indicator, and live patching", () => {
  const items = st.selectSidebarThreads({ pages: [{ threads: [thr("12"), thr("10"), thr("8")] }] });
  const hl = (path: string, id: string, collapsed: boolean) => st.resolveHighlight(path, "dev", id, items, collapsed);
  expect(hl("dev", "10", false)).toEqual({ highlightChannel: false, activeThreadId: "10" });
  expect(hl("dev", "10", true)).toEqual({ highlightChannel: true, activeThreadId: undefined });
  expect(hl("dev", "99", false)).toEqual({ highlightChannel: true, activeThreadId: undefined });
  expect(hl("ops", "10", false)).toEqual({ highlightChannel: false, activeThreadId: undefined });

  const [unread, active, seen] = items;
  if (!unread || !active || !seen) throw new Error("expected 3 items");
  const u = st.isSidebarThreadUnread;
  expect([
    u(unread, 9, "10", false),
    u(active, 9, "10", false),
    u(seen, 9, "10", false),
    u(unread, 9, undefined, true),
  ]).toEqual([true, false, false, false]);

  const props = {
    params: board,
    channel: "dev",
    threads: items,
    activeThreadId: "10",
    lastSeen: 9,
    suppressUnread: false,
    onNavigate: () => {},
  };
  const rows = ChannelThreads(props)?.props.children as {
    props: { children: [{ props: Record<string, unknown> }, unknown] };
  }[];
  expect(rows[0]?.props.children[0].props).toMatchObject({
    to: "/$org/$board/t/$id",
    params: { ...board, id: "12" },
    search: { channel: "dev" },
  });
  expect(rows[0]?.props.children[1]).toMatchObject({ props: { className: "shell-channel-unread" } });
  expect([
    rows[1]?.props.children[0].props["aria-current"],
    rows[1]?.props.children[1],
    rows[2]?.props.children[1],
  ]).toEqual(["page", false, false]);

  const init = { pages: [{ threads: [thr("5", { text: "Orig" })] }], pageParams: [undefined] };
  const patch = st.patchCachedThreadPages;
  const p1 = patch(init, { type: "message.posted", message: msg("6", { text: "New" }) });
  const reply = { type: "message.posted", message: msg("7", { re: "5", thread: "5" }) };
  const p2 = patch(p1, reply);
  expect(patch(p2, reply)).toBe(p2);
  expect(st.selectSidebarThreads(p2).map((t) => `${t.id}:${t.activityIndex}`)).toEqual(["5:7", "6:6"]);
  const p3 = patch(p2, { type: "message.edited", message: msg("5", { text: "Renamed" }) });
  expect(st.selectSidebarThreads(p3)[0]?.preview).toBe("Renamed");
  expect(
    st
      .selectSidebarThreads(patch(p3, { type: "message.deleted", message: msg("5", { deleted: true }) }))
      .map((t) => t.id),
  ).toEqual(["6"]);
});
