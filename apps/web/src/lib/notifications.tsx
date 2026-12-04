import type { Person, SessionState } from "@openboard/contract";
import type { QueryClient } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import type { BoardEvent } from "@the-vibe-company/openboard";
import { useEffect, useState } from "react";
import { sessionQuery } from "../api/session.ts";
import { markdownPreview } from "../markdown.ts";
import "./notifications.css";

export type NotificationStatus = "unsupported" | "denied" | "off" | "on";

export interface NotificationLike {
  onclick: ((ev: Event) => unknown) | null;
  close(): void;
}

export interface NotificationConstructorLike {
  readonly permission: NotificationPermission;
  requestPermission(): Promise<NotificationPermission>;
  new (title: string, options?: NotificationOptions): NotificationLike;
}

const PREF_KEY = "ob:notify:mentions";
const PREF_EVENT = "ob:notify-pref";
const OPEN_EVENT = "ob:mention-open";
const NOTIFIED_MENTION_LIMIT = 500;

function defaultNotificationCtor(): NotificationConstructorLike | null {
  return typeof Notification === "function" ? (Notification as unknown as NotificationConstructorLike) : null;
}

function readPref(): "on" | "off" {
  try {
    return localStorage.getItem(PREF_KEY) === "on" ? "on" : "off";
  } catch {
    return "off";
  }
}

function writePref(value: "on" | "off") {
  try {
    localStorage.setItem(PREF_KEY, value);
  } catch {}
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PREF_EVENT));
}

export function getNotificationStatus(
  ctor: NotificationConstructorLike | null = defaultNotificationCtor(),
): NotificationStatus {
  if (!ctor) return "unsupported";
  if (ctor.permission === "denied") return "denied";
  if (ctor.permission === "granted" && readPref() === "on") return "on";
  return "off";
}

/** Requests permission strictly from an explicit user-activation gesture (click handler). */
export async function toggleMentionNotifications(
  ctor: NotificationConstructorLike | null = defaultNotificationCtor(),
): Promise<NotificationStatus> {
  const current = getNotificationStatus(ctor);
  if (current === "unsupported" || current === "denied" || !ctor) return current;
  if (current === "on") {
    writePref("off");
    return "off";
  }
  const perm = ctor.permission === "granted" ? "granted" : await Promise.resolve(ctor.requestPermission());
  if (perm === "granted") {
    writePref("on");
    return "on";
  }
  writePref("off");
  return perm === "denied" ? "denied" : "off";
}

const fenceMarker = /^ {0,3}(~{3,}|`{3,})(.*)$/;
const quotePrefix = /^ {0,3}>[ \t]?/;
const listPrefix = /^ {0,3}(?:[-*+]|\d{1,9}[.)]) {1,4}/;

function openFence(line: string) {
  let continuation = "^";
  let quoted = false;
  for (let depth = 0; depth < 32; depth++) {
    const quote = quotePrefix.exec(line)?.[0];
    const prefix = quote ?? listPrefix.exec(line)?.[0];
    if (!prefix) break;
    quoted ||= Boolean(quote);
    continuation += quote ? quotePrefix.source.slice(1) : ` {${prefix.length}}`;
    line = line.slice(prefix.length);
  }
  const [, marker, info] = fenceMarker.exec(line) ?? [];
  if (!marker || (marker.startsWith("`") && info?.includes("`"))) return undefined;
  return { marker, continuation: new RegExp(continuation), quoted };
}

function stripCode(text: string): string {
  let fence: ReturnType<typeof openFence>;
  return text
    .split(/\r\n?|\n/)
    .map((line) => {
      if (fence) {
        // A fence opened in a quote or list ends when its container ends.
        const prefix = fence.continuation.exec(line)?.[0];
        if (prefix !== undefined) {
          const [, marker, info] = fenceMarker.exec(line.slice(prefix.length)) ?? [];
          if (marker && marker[0] === fence.marker[0] && marker.length >= fence.marker.length && !info?.trim()) {
            fence = undefined;
          }
          return "";
        }
        if (!fence.quoted && !line.trim()) return "";
      }
      fence = openFence(line);
      return fence ? "" : line.replace(/(?<!`)(`+)(?!`).+?(?<!`)\1(?!`)/g, " ");
    })
    .join("\n");
}

type MentionMessage = Extract<BoardEvent, { type: "message.posted" }>["message"];

// Use core's handle grammar, with a leading slash also excluded for URL paths.
const handleName = "[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?";
const mentionToken = new RegExp(
  String.raw`(?<![\w@./-])@(?:\[([^\]\s]+)\]|(${handleName}(?:/${handleName})?)(?!:\S|[a-z0-9_/-]|\.(?=[a-z0-9])))`,
  "gi",
);

export function isMentionForPerson(message: MentionMessage, person: Pick<Person, "principal" | "handle">): boolean {
  if (message.deleted) return false;
  if (message.by.principal === person.principal || message.by.actor === person.principal) return false;
  const handle = person.handle.trim().toLowerCase();
  // The server can resolve tokens inside code or URLs. Only consult metadata for tokens in prose.
  for (const [written, actor, bare] of stripCode(message.text).matchAll(mentionToken)) {
    if (actor !== undefined) {
      if (actor === person.principal) return true;
      continue;
    }
    const metadata = message.mentions?.find((m) => m.written.toLowerCase() === written.toLowerCase());
    if (metadata?.actor) {
      if (metadata.actor.id === person.principal) return true;
      continue;
    }
    if (bare?.toLowerCase() !== handle) continue;
    if (!metadata?.candidates.length || metadata.candidates.some(({ id }) => id === person.principal)) return true;
  }
  return false;
}

export function notifyMentionEvent(
  event: BoardEvent,
  opts: {
    org: string;
    board: string;
    person: Pick<Person, "principal" | "handle"> | null | undefined;
    notified: Set<string>;
    onSelect: (messageId: string) => void;
    ctor?: NotificationConstructorLike | null;
    focusWindow?: () => void;
  },
): NotificationLike | null {
  if (event.type !== "message.posted" || !opts.person) return null;
  const key = `${opts.org}/${opts.board}/${event.message.id}`;
  if (opts.notified.has(key)) return null;
  const ctor = opts.ctor === undefined ? defaultNotificationCtor() : opts.ctor;
  if (!ctor || getNotificationStatus(ctor) !== "on") return null;
  if (!isMentionForPerson(event.message, opts.person)) return null;
  const who = event.message.author?.name || event.message.author?.handle || "Someone";
  const body = markdownPreview(event.message.text, event.message.mentions).slice(0, 180) || "Open thread to view";
  let note: NotificationLike;
  try {
    note = new ctor(`${who} mentioned you in #${event.message.channel}`, {
      body,
      tag: `ob-mention-${opts.org}-${opts.board}-${event.message.id}`,
    });
  } catch {
    return null;
  }
  opts.notified.add(key);
  if (opts.notified.size > NOTIFIED_MENTION_LIMIT) {
    const oldest = opts.notified.values().next();
    if (!oldest.done) opts.notified.delete(oldest.value);
  }
  note.onclick = () => {
    (opts.focusWindow ?? (() => window.focus()))();
    note.close();
    opts.onSelect(event.message.id);
  };
  return note;
}

export function useMentionNotifications() {
  const [status, setStatus] = useState<NotificationStatus>(() => getNotificationStatus());
  useEffect(() => {
    const sync = () => setStatus(getNotificationStatus());
    window.addEventListener("storage", sync);
    window.addEventListener(PREF_EVENT, sync);
    return () => {
      window.removeEventListener("storage", sync);
      window.removeEventListener(PREF_EVENT, sync);
    };
  }, []);
  return {
    status,
    toggle: async () => setStatus(await toggleMentionNotifications()),
  };
}

export function notifyLiveMention(
  board: { org: string; board: string },
  event: BoardEvent,
  queries: Pick<QueryClient, "getQueryData">,
  notified: Set<string>,
) {
  const person = queries.getQueryData<SessionState>(sessionQuery.queryKey)?.person;
  return notifyMentionEvent(event, {
    org: board.org,
    board: board.board,
    person,
    notified,
    onSelect: (id) => {
      const detail = { org: board.org, board: board.board, id };
      const nav = new CustomEvent(OPEN_EVENT, { cancelable: true, detail });
      window.dispatchEvent(nav);
      if (!nav.defaultPrevented) {
        const path = `/${encodeURIComponent(board.org)}/${encodeURIComponent(board.board)}/t/${encodeURIComponent(id)}`;
        window.location.assign(`${path}#reply-${encodeURIComponent(id)}`);
      }
    },
  });
}

export function useReplyHighlight(rootId: string | undefined, replies: readonly { id: string }[] | undefined) {
  const hash = useLocation({ select: (l) => l.hash });
  const targetId = /^#?reply-(\d+)$/.exec(hash)?.[1] ?? null;
  const ready = Boolean(targetId && (rootId === targetId || replies?.some((r) => r.id === targetId)));
  const [active, setActive] = useState<string | null>(null);
  useEffect(() => {
    if (!targetId || !ready) {
      setActive(null);
      return;
    }
    document.getElementById(`reply-${targetId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    setActive(targetId);
    const timer = window.setTimeout(() => setActive(null), 2500);
    return () => window.clearTimeout(timer);
  }, [targetId, ready]);
  return active;
}

export function useMentionNotificationNavigation() {
  const navigate = useNavigate();
  useEffect(() => {
    const onOpen = (event: Event) => {
      if (event.defaultPrevented) return;
      const detail = (event as CustomEvent<{ org: string; board: string; id: string }>).detail;
      if (!detail) return;
      event.preventDefault();
      void navigate({
        to: "/$org/$board/t/$id",
        params: { org: detail.org, board: detail.board, id: detail.id },
        hash: `reply-${detail.id}`,
      });
    };
    window.addEventListener(OPEN_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EVENT, onOpen);
  }, [navigate]);
}

export function MentionAlertsButton() {
  const { status, toggle } = useMentionNotifications();
  if (status === "unsupported") return null;
  const label = status === "denied" ? "Alerts blocked" : status === "on" ? "Alerts on" : "Alerts";
  return (
    <button
      type="button"
      className="composer-tool-btn"
      aria-pressed={status === "on"}
      disabled={status === "denied"}
      title={status === "denied" ? "Browser notifications are blocked for this site" : "Notify on live @mentions"}
      onClick={() => void toggle()}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        aria-hidden="true"
      >
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0" />
      </svg>
      {label}
    </button>
  );
}
