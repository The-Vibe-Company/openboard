import { Link } from "@tanstack/react-router";
import { isSidebarThreadUnread, type SidebarThread } from "./sidebar-threads.ts";

type Props = {
  params: { org: string; board: string };
  channel: string;
  threads: readonly SidebarThread[];
  activeThreadId: string | undefined;
  lastSeen: number;
  suppressUnread: boolean;
  onNavigate: () => void;
};

export function ChannelThreads(p: Props) {
  if (p.threads.length === 0) return null;
  return (
    <ul className="shell-channel-threads" aria-label={`Recent threads in ${p.channel}`}>
      {p.threads.map((t) => (
        <li key={t.id} className="shell-channel-thread-item">
          <Link
            className="shell-channel-thread-link"
            to="/$org/$board/t/$id"
            params={{ ...p.params, id: t.id }}
            search={{ channel: p.channel }}
            aria-current={t.id === p.activeThreadId ? "page" : undefined}
            activeOptions={{ exact: true, includeSearch: false }}
            title={t.preview}
            onClick={p.onNavigate}
          >
            {t.preview}
          </Link>
          {isSidebarThreadUnread(t, p.lastSeen, p.activeThreadId, p.suppressUnread) && (
            <span className="shell-channel-unread" role="img" aria-label={`Unread: ${t.preview}`} />
          )}
        </li>
      ))}
    </ul>
  );
}
