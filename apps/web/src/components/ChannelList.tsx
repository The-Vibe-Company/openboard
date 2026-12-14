import type { Channel } from "@openboard/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation, useMatch } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { archivedChannelsQuery, channelsQuery, threadsQuery } from "../api/board.ts";
import { followBoard, subscribeBoardEvents } from "../api/live.ts";
import { type ChannelNode, channelTree, lastSeenIndex } from "./channel-tree.ts";
import { ChannelThreads } from "./ChannelThreads.tsx";
import {
  isThreadsCollapsed,
  patchCachedThreadPages,
  resolveHighlight,
  type SidebarThread,
  threadFoldKey,
  useSidebarThreads,
} from "./sidebar-threads.ts";
import "./ChannelList.css";

type Props = {
  params: { org: string; board: string };
  channels: readonly Channel[];
  archived: readonly Channel[];
  selected: string;
  onNavigate: () => void;
  visible: boolean;
};

export function useChannelSelection(
  params: Props["params"],
  channels: readonly Channel[] | undefined,
  parsed?: string,
) {
  const { data: archived = [], isPending } = useQuery({ ...archivedChannelsQuery(params), enabled: !!channels });
  const requested = useLocation({ select: ({ searchStr }) => new URLSearchParams(searchStr).get("channel") });
  const matches = ({ path }: Channel) => path === requested || path === parsed;
  const archivedPaths = new Set(archived.map(({ path }) => path));
  const active = channels?.filter(({ path }) => !archivedPaths.has(path)) ?? [];
  const match = archived.find(matches) ?? active.find(matches);
  const pending = isPending && !match && Boolean(requested || parsed || !channels?.length);
  return { selected: match?.path ?? active[0]?.path ?? "", active, archived, pending };
}

export function useChannelLive({ org, board }: Props["params"], enabled: boolean) {
  const queries = useQueryClient();
  const [reconnecting, setReconnecting] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const scope = { org, board };
    const options = channelsQuery(scope);
    const { queryKey } = options;
    let connected = false;
    const unsubscribe = subscribeBoardEvents(scope, (event) => {
      if ("message" in event && event.message) {
        const threadKey = threadsQuery(scope, event.message.channel).queryKey;
        if (
          queries.getQueryData(threadKey) !== undefined &&
          queries.getQueriesData({ queryKey: threadKey, exact: true, type: "active" }).length === 0
        ) {
          queries.setQueryData(threadKey, (cached) =>
            patchCachedThreadPages(cached, { type: event.type, message: event.message }),
          );
        }
      }
      if (event.type !== "message.posted") return;
      const { id, channel: path, re } = event.message;
      const lastIndex = Number(id);
      function updateIndex() {
        queries.setQueryData(queryKey, (index) => {
          const channel = index?.channels.find((item) => item.path === path);
          if (!index || !channel || lastIndex <= (channel.lastIndex ?? 0)) return index;
          const updated = { ...channel, lastIndex, messages: (channel.messages ?? 0) + 1 };
          if (re === null) updated.threads = (updated.threads ?? 0) + 1;
          return { ...index, channels: index.channels.map((item) => (item === channel ? updated : item)) };
        });
      }
      if (!queries.isFetching({ queryKey })) return updateIndex();
      void queries.fetchQuery({ ...options, staleTime: 0 }).then(updateIndex, () => {});
    });
    function connect(path: string) {
      const source = new EventSource(path);
      // Reconcile known channels updated between the snapshot and the first connection.
      source.onopen = () => {
        if (!connected) void queries.invalidateQueries({ queryKey });
        connected = true;
      };
      return source;
    }
    const stop = followBoard(scope, queries, connect, undefined, setReconnecting);
    return () => {
      stop();
      unsubscribe();
      setReconnecting(false);
    };
  }, [org, board, enabled, queries]);
  return reconnecting;
}

function readStorage(key: string): Record<string, number | boolean> {
  try {
    return { ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  } catch {
    return {};
  }
}

export function ChannelList({ params, channels, archived, selected, onNavigate, visible }: Props) {
  const key = `openboard:channels:${params.org}/${params.board}`;
  const [state, setState] = useState(() => readStorage(key));
  const update = useCallback(
    (path: string, value: number | boolean) => {
      const stored = readStorage(key);
      const next = typeof value === "number" ? Math.max(value, lastSeenIndex(stored, path)) : value;
      try {
        localStorage.setItem(key, JSON.stringify({ ...stored, [path]: next }));
      } catch {
        // Keep the current session's state when storage is unavailable.
      }
      setState((previous) => ({ ...previous, [path]: next }));
    },
    [key],
  );
  const feed = useMatch({ from: "/$org/$board/", shouldThrow: false });
  const threadMatch = useMatch({ from: "/$org/$board/t/$id", shouldThrow: false });
  const { byChannel, activeThreadId, activeChannel } = useSidebarThreads(params, threadMatch?.params.id, selected);
  const lastIndex = feed ? (channels.find(({ path }) => path === selected)?.lastIndex ?? 0) : 0;
  useEffect(() => {
    if (lastIndex > lastSeenIndex(state, selected)) update(selected, lastIndex);
  }, [selected, lastIndex, state, update]);

  if (!visible) return null;
  return (
    <nav aria-label="Channels" className="shell-channels">
      <h2>Channels</h2>
      <ChannelBranches
        {...{ params, onNavigate, state, update, activeThreadId }}
        selected={activeChannel}
        isFeed={Boolean(feed)}
        threadsByChannel={byChannel}
        nodes={channelTree(channels, state, activeChannel)}
      />
      {archived.length > 0 && (
        <details className="shell-archived-channels">
          <summary>Archived</summary>
          <ul>
            {archived.map(({ path }) => (
              <li key={path}>
                <Link
                  to="/$org/$board"
                  params={params}
                  search={{ channel: path }}
                  aria-current={path === activeChannel ? "page" : undefined}
                  onClick={onNavigate}
                  activeOptions={{ exact: true, includeSearch: true }}
                >
                  {path}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </nav>
  );
}

type BranchProps = Pick<Props, "params" | "selected" | "onNavigate"> & {
  nodes: ChannelNode[];
  state: Readonly<Record<string, number | boolean>>;
  update: (path: string, closed: boolean) => void;
  isFeed: boolean;
  activeThreadId: string | undefined;
  threadsByChannel: ReadonlyMap<string, readonly SidebarThread[]>;
};

function ChannelBranches({ nodes, ...props }: BranchProps) {
  const { params, selected, onNavigate, state, update, isFeed, activeThreadId, threadsByChannel } = props;
  return (
    <ul>
      {nodes.map(({ path, label, channel, children, hasUnreadDescendant, active }) => {
        const hasChildren = children.length > 0;
        const foldKey = `fold:${path}`;
        const closed = hasChildren && state[foldKey] === true;
        const threads = channel ? (threadsByChannel.get(path) ?? []) : [];
        const hasThreads = threads.length > 0;
        const threadsKey = threadFoldKey(path);
        const threadsClosed = hasThreads && isThreadsCollapsed(state, path);
        const highlight = resolveHighlight(path, selected, activeThreadId, threads, threadsClosed);
        return (
          <li key={path}>
            {hasChildren && (
              <button
                type="button"
                className="shell-channel-group"
                aria-expanded={!closed}
                aria-current={closed && active && selected !== path ? "true" : undefined}
                onClick={() => update(foldKey, !closed)}
              >
                <span aria-hidden="true">{closed ? "▸" : "▾"}</span>
                {closed && hasUnreadDescendant && (
                  <span className="shell-channel-unread" role="img" aria-label="Unread channels" />
                )}{" "}
                {label}
              </button>
            )}
            {channel && (
              <div className="shell-channel-row">
                {hasThreads && (
                  <button
                    type="button"
                    className="shell-channel-threads-toggle"
                    aria-expanded={!threadsClosed}
                    aria-label={`Recent threads in ${path}`}
                    onClick={() => update(threadsKey, !threadsClosed)}
                  >
                    <span aria-hidden="true">{threadsClosed ? "▸" : "▾"}</span>
                  </button>
                )}
                <Link
                  to="/$org/$board"
                  params={params}
                  search={{ channel: path }}
                  aria-current={highlight.highlightChannel ? "page" : undefined}
                  aria-label={path}
                  onClick={onNavigate}
                  activeOptions={{ exact: true, includeSearch: true }}
                >
                  {hasChildren ? path.split("/").at(-1) : label}
                </Link>
                {path !== selected && (channel.lastIndex ?? 0) > lastSeenIndex(state, path) && (
                  <span className="shell-channel-unread" role="img" aria-label={`Unread in ${path}`} />
                )}
                {channel.threads !== undefined && <small title={`Threads in ${path}`}>{channel.threads}</small>}
              </div>
            )}
            {channel && hasThreads && !threadsClosed && (
              <ChannelThreads
                {...{ params, threads, onNavigate }}
                channel={path}
                activeThreadId={highlight.activeThreadId}
                lastSeen={lastSeenIndex(state, path)}
                suppressUnread={isFeed && path === selected}
              />
            )}
            {hasChildren && !closed && <ChannelBranches nodes={children} {...props} />}
          </li>
        );
      })}
    </ul>
  );
}
