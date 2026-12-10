import { useQuery } from "@tanstack/react-query";
import type { ClipboardEvent, KeyboardEvent, RefObject } from "react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { actorsQuery, type TaskActor } from "../api/tasks.ts";
import { Avatar, Textarea } from "../ui/index.ts";
import { type Board, onComposerKeyDown } from "./ComposerHelpers.ts";
import { applyMentionSelection, findMentionTrigger, rankMentionActors } from "./composer-mentions.ts";

type MentionUi = { caret: { start: number; end: number } | null; dismissedAt: number | null; selectedId?: string };
type Draft = {
  channel: string;
  text: string;
  setText: (v: string) => void;
  pending: boolean;
  picked: RefObject<Map<string, string>>;
  onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => void;
};
const EMPTY_UI: MentionUi = { caret: null, dismissedAt: null };
const optionDomId = (listId: string, actorId: string) => `${listId}-opt-${encodeURIComponent(actorId)}`;

function useMentionMenu(board: Board | undefined, draftKey: string, s: Draft) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const activeRef = useRef<HTMLButtonElement>(null);
  const lastDraftKey = useRef(draftKey);
  const [ui, setUi] = useState<MentionUi>(EMPTY_UI);
  useEffect(() => {
    if (lastDraftKey.current === draftKey) return;
    lastDraftKey.current = draftKey;
    s.picked.current.clear();
    setUi(EMPTY_UI);
  }, [draftKey, s.picked]);
  const trigger = !s.pending && ui.caret ? findMentionTrigger(s.text, ui.caret.start, ui.caret.end) : null;
  const query = trigger?.query;
  const { data } = useQuery({ ...actorsQuery(board ?? { org: "", board: "" }), enabled: Boolean(board && trigger) });
  const matches = useMemo(
    () => (query !== undefined ? rankMentionActors(data?.actors ?? [], query) : []),
    [data?.actors, query],
  );
  const open = Boolean(board && trigger && trigger.start !== ui.dismissedAt && matches.length > 0);
  const active = open ? (matches.find((a) => a.id === ui.selectedId) ?? matches[0]) : undefined;
  useEffect(() => {
    if (open && active) activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [open, active]);
  const select = (actor: TaskActor) => {
    if (!trigger) return;
    const next = applyMentionSelection(s.text, trigger, actor.handle);
    s.picked.current.set(actor.handle.toLowerCase(), actor.id);
    flushSync(() => {
      s.setText(next.value);
      setUi({ caret: { start: next.caret, end: next.caret }, dismissedAt: null });
    });
    textareaRef.current?.focus();
    textareaRef.current?.setSelectionRange(next.caret, next.caret);
  };
  const sync = (el: HTMLTextAreaElement) => {
    const caret = el.selectionStart === null ? null : { start: el.selectionStart, end: el.selectionEnd };
    const next = caret ? findMentionTrigger(el.value, caret.start, caret.end) : null;
    setUi((cur) => ({
      caret,
      dismissedAt: next && next.start === cur.dismissedAt ? cur.dismissedAt : null,
      selectedId: next?.start === trigger?.start && next?.query === trigger?.query ? cur.selectedId : undefined,
    }));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!open || !active || !trigger || e.nativeEvent.isComposing || e.currentTarget.readOnly) return false;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return false;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const idx = matches.indexOf(active) + (e.key === "ArrowDown" ? 1 : -1);
      setUi((cur) => ({ ...cur, selectedId: matches[(idx + matches.length) % matches.length]?.id }));
    } else if (e.key === "Enter" || e.key === "Tab") select(active);
    else if (e.key === "Escape") setUi((cur) => ({ ...cur, dismissedAt: trigger.start }));
    else return false;
    e.preventDefault();
    return true;
  };
  return {
    refs: { wrapRef, textareaRef, activeRef },
    open,
    matches,
    active,
    select,
    sync,
    onKeyDown,
    clearUi: () => setUi(EMPTY_UI),
  };
}

export function ComposerTextarea(p: {
  board?: Board;
  replyTo?: string;
  id: string;
  placeholder: string;
  s: Draft;
  onEditLastOwn?: () => void;
}) {
  const listId = useId();
  const key = `${p.board?.org ?? ""}/${p.board?.board ?? ""}:${p.replyTo ? `t:${p.replyTo}` : `c:${p.s.channel}`}`;
  const m = useMentionMenu(p.board, key, p.s);
  return (
    <div ref={m.refs.wrapRef} className="composer-input-wrap">
      {m.open && (
        <div id={listId} className="composer-mention-menu" role="listbox" aria-label="Mention someone">
          {m.matches.map((actor) => {
            const active = actor.id === m.active?.id;
            const label = actor.name || actor.handle;
            return (
              <button
                key={actor.id}
                id={optionDomId(listId, actor.id)}
                ref={active ? m.refs.activeRef : undefined}
                type="button"
                tabIndex={-1}
                role="option"
                aria-selected={active}
                data-active={active || undefined}
                className="composer-mention-option"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => m.select(actor)}
              >
                <span aria-hidden="true">
                  <Avatar name={label} src={actor.avatar ?? undefined} />
                </span>
                <span className="composer-mention-text">
                  <span>{label}</span>
                  <span className="composer-mention-handle">@{actor.handle}</span>
                </span>
                {actor.kind !== "person" && <span className="composer-mention-kind">{actor.kind}</span>}
              </button>
            );
          })}
        </div>
      )}
      <Textarea
        ref={m.refs.textareaRef}
        id={p.id}
        rows={3}
        placeholder={p.placeholder}
        value={p.s.text}
        readOnly={p.s.pending}
        aria-autocomplete="list"
        aria-controls={m.open ? listId : undefined}
        aria-activedescendant={m.open && m.active ? optionDomId(listId, m.active.id) : undefined}
        onChange={(e) => {
          p.s.setText(e.currentTarget.value);
          m.sync(e.currentTarget);
        }}
        onFocus={(e) => m.sync(e.currentTarget)}
        onSelect={(e) => m.sync(e.currentTarget)}
        onBlur={(e) => !m.refs.wrapRef.current?.contains(e.relatedTarget) && m.clearUi()}
        onPaste={p.s.pending ? undefined : p.s.onPaste}
        onKeyDown={(e) => !m.onKeyDown(e) && onComposerKeyDown(e, p.s.setText, p.onEditLastOwn)}
      />
    </div>
  );
}
