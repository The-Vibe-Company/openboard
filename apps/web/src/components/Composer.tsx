import { useQuery } from "@tanstack/react-query";
import { BoardError } from "@the-vibe-company/openboard";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { type Ref, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { sessionQuery } from "../api/session.ts";
import { MentionAlertsButton } from "../lib/notifications.tsx";
import { Button, Input, PaperclipIcon, TagIcon } from "../ui/index.ts";
import { ComposerAttachments } from "./ComposerAttachments.tsx";
import { type Board, type Uploaded, useComposerFiles, useDraftText } from "./ComposerHelpers.ts";
import { ComposerTextarea } from "./ComposerMentionMenu.tsx";
import { rewritePickedMentions } from "./composer-mentions.ts";
import { SendLaterButton, SendLaterPopover } from "./SendLaterPopover.tsx";
import "./Composer.css";

export type ComposerDraft = { text: string; id: string; attachments?: string[]; labels?: Record<string, string> };
export type TaskComposerDraft = ComposerDraft & { needs?: string[] };
type ComposerProps = {
  ref?: Ref<HTMLFormElement>;
  board?: Board;
  replyTo?: string;
  allowTask?: boolean;
  defaultMode?: "message" | "task";
  placeholder?: string;
  submitLabel?: string;
  onPost: (draft: ComposerDraft) => Promise<void>;
  onCreateTask?: (draft: TaskComposerDraft) => Promise<void>;
  onEditLastOwn?: () => void;
  onScheduled?: () => Promise<void> | void;
};

export function parseLabelInput(raw: string): Record<string, string> | undefined {
  const entries = raw
    .split(/[,\n]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (entries.length === 0) return undefined;
  const labels: Record<string, string> = {};
  for (const entry of entries) {
    const eq = entry.indexOf("=");
    if (eq === -1) labels[entry] = "true";
    else {
      const key = entry.slice(0, eq).trim();
      const value = entry.slice(eq + 1).trim();
      if (key) labels[key] = value || "true";
    }
  }
  return Object.keys(labels).length ? labels : undefined;
}

function parseNeedsInput(raw: string): string[] | undefined {
  const ids = raw
    .split(/[,\s]+/)
    .map((p) => p.replace(/^#/, "").trim())
    .filter((p) => /^\d+$/.test(p));
  return ids.length ? ids : undefined;
}

function randomClientId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), (part) => part.toString(16).padStart(8, "0")).join("");
}

async function dispatchComposerDraft(
  mode: "message" | "task",
  text: string,
  id: string,
  files: readonly Uploaded[],
  labelsText: string,
  needsText: string,
  onPost: ComposerProps["onPost"],
  onCreateTask: ComposerProps["onCreateTask"],
) {
  const attachments = files.length ? files.map((file) => file.id) : undefined;
  const labels = parseLabelInput(labelsText);
  const draft: ComposerDraft = { text, id, ...(attachments ? { attachments } : {}), ...(labels ? { labels } : {}) };
  if (mode === "task" && onCreateTask) {
    const needs = parseNeedsInput(needsText);
    await onCreateTask({ ...draft, ...(needs ? { needs } : {}) });
  } else {
    await onPost(draft);
  }
}

function useUploadBoard(board?: Board) {
  const { data: session, error } = useQuery({ ...sessionQuery, enabled: Boolean(board) });
  // An explicit empty proof skips per-upload session lookups in tokenless sessions.
  const uploadBoard = board && session ? { ...board, csrf: session.csrf ?? "" } : undefined;
  return { uploadBoard, sessionError: board && !session ? error : null };
}

function useComposerState({ board, replyTo, defaultMode, onPost, onCreateTask, allowTask }: ComposerProps) {
  const [selectedMode, setMode] = useState(defaultMode ?? "message");
  const mode = allowTask && onCreateTask ? selectedMode : "message";
  const [showLabels, setShowLabels] = useState(false);
  const [showSendLater, setShowSendLater] = useState(false);
  const { channel, text, setText, clearDraft } = useDraftText(board, replyTo);
  const [labelsText, setLabelsText] = useState("");
  const [needsText, setNeedsText] = useState("");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const clientId = useRef<string | null>(null);
  const picked = useRef(new Map<string, string>());
  const submitting = useRef(false);
  const { uploadBoard, sessionError } = useUploadBoard(board);
  const att = useComposerFiles(uploadBoard, clientId, setError, pending);
  const canSubmit = Boolean(text.trim() || (mode === "message" && att.files.length > 0));
  const clear = () => {
    clearDraft();
    picked.current.clear();
    setLabelsText("");
    setNeedsText("");
    att.clearFiles();
    clientId.current = null;
  };
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || att.uploading || !canSubmit) return;
    clientId.current ??= randomClientId();
    submitting.current = true;
    setPending(true);
    setError(null);
    setStatus(null);
    try {
      const body = rewritePickedMentions(text, picked.current);
      await dispatchComposerDraft(mode, body, clientId.current, att.files, labelsText, needsText, onPost, onCreateTask);
      clear();
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error("Could not post the message."));
    } finally {
      submitting.current = false;
      setPending(false);
    }
  }
  const update = (setter: (value: string) => void) => (value: string) => {
    setter(value);
    setStatus(null);
    clientId.current = null;
  };
  return {
    ...att,
    mode,
    setMode: (next: typeof mode) => {
      if (next !== mode) clientId.current = null;
      if (next === "task") setShowSendLater(false);
      setMode(next);
    },
    channel,
    showLabels,
    setShowLabels,
    showSendLater,
    setShowSendLater,
    uploadBoard,
    clear,
    status,
    setStatus,
    text,
    setText: update(setText),
    picked,
    labelsText,
    setLabelsText: update(setLabelsText),
    needsText,
    setNeedsText: update(setNeedsText),
    canSubmit,
    pending,
    error: error ?? sessionError,
    submit,
  };
}

export function Composer(props: ComposerProps) {
  const { ref, board, replyTo, allowTask, placeholder, submitLabel, onCreateTask, onEditLastOwn, onScheduled } = props;
  const messageId = useId();
  const s = useComposerState(props);
  const isTask = s.mode === "task";
  const hint = isTask ? "Describe the task… First line becomes the task title" : "Write a message… Markdown supported";
  return (
    <form
      ref={ref}
      className="composer"
      data-dragging={s.dragging || undefined}
      onSubmit={s.submit}
      {...s.dragHandlers}
    >
      <label htmlFor={messageId} className={allowTask ? "sr-only" : "composer-label"}>
        Message
      </label>
      <ComposerTextarea
        id={messageId}
        board={board}
        replyTo={replyTo}
        placeholder={placeholder ?? hint}
        s={s}
        onEditLastOwn={onEditLastOwn}
      />
      {s.dragging && <div className="composer-drop-hint">Drop files to attach</div>}
      <ComposerExtras
        isTask={isTask}
        showLabels={s.showLabels}
        pending={s.pending}
        labelsText={s.labelsText}
        needsText={s.needsText}
        onLabels={s.setLabelsText}
        onNeeds={s.setNeedsText}
      />
      {s.showSendLater && !isTask && (
        <SendLaterPopover
          s={s}
          replyTo={replyTo}
          labels={parseLabelInput(s.labelsText)}
          onClose={() => s.setShowSendLater(false)}
          onScheduled={onScheduled}
        />
      )}
      <ComposerAttachments files={s.attachments} onRemove={s.removeFile} />
      <ComposerFooter
        hasBoard={Boolean(board)}
        isTask={isTask}
        showLabels={s.showLabels}
        submitLabel={submitLabel}
        uploading={s.uploading}
        pending={s.pending}
        canSubmit={s.canSubmit}
        canAttach={Boolean(s.uploadBoard)}
        onFilesSelected={s.onFilesSelected}
        onToggleLabels={() => s.setShowLabels((cur) => !cur)}
        sendLater={{ show: s.showSendLater, onToggle: () => s.setShowSendLater((cur) => !cur) }}
      >
        {allowTask && onCreateTask && (
          <fieldset className="composer-mode" aria-label="Post type">
            <button type="button" aria-pressed={s.mode === "message"} onClick={() => s.setMode("message")}>
              Message
            </button>
            <button type="button" aria-pressed={s.mode === "task"} onClick={() => s.setMode("task")}>
              Task
            </button>
          </fieldset>
        )}
      </ComposerFooter>
      {s.status && <p role="status">{s.status}</p>}
      {s.error && (
        <div role="alert">
          <div>{s.error.message}</div>
          {s.error instanceof BoardError && s.error.hint && <div>{s.error.hint}</div>}
        </div>
      )}
    </form>
  );
}

function ComposerExtras({
  isTask,
  showLabels,
  pending,
  labelsText,
  needsText,
  onLabels,
  onNeeds,
}: {
  isTask: boolean;
  showLabels: boolean;
  pending: boolean;
  labelsText: string;
  needsText: string;
  onLabels: (value: string) => void;
  onNeeds: (value: string) => void;
}) {
  const labelsId = useId();
  const needsId = useId();
  if (!isTask && !showLabels) return null;
  return (
    <div className="composer-extras">
      {showLabels && (
        <div>
          <label htmlFor={labelsId}>Labels (comma-separated key=value)</label>
          <Input
            id={labelsId}
            name="labels"
            placeholder="stage=review, priority=high"
            value={labelsText}
            disabled={pending}
            onChange={(e) => onLabels(e.currentTarget.value)}
          />
        </div>
      )}
      {isTask && (
        <div>
          <label htmlFor={needsId}>Depends on task IDs</label>
          <Input
            id={needsId}
            placeholder="e.g. 12, 15"
            value={needsText}
            disabled={pending}
            onChange={(e) => onNeeds(e.currentTarget.value)}
          />
        </div>
      )}
    </div>
  );
}

function ComposerFooter({
  children,
  hasBoard,
  isTask,
  showLabels,
  sendLater,
  submitLabel,
  uploading,
  pending,
  canSubmit,
  canAttach,
  onFilesSelected,
  onToggleLabels,
}: {
  children: ReactNode;
  hasBoard: boolean;
  isTask: boolean;
  showLabels: boolean;
  sendLater: { show: boolean; onToggle: () => void };
  submitLabel?: string;
  uploading: boolean;
  pending: boolean;
  canSubmit: boolean;
  canAttach: boolean;
  onFilesSelected: (event: ChangeEvent<HTMLInputElement>) => Promise<void>;
  onToggleLabels: () => void;
}) {
  const fileInput = useRef<HTMLInputElement>(null);
  return (
    <div className="composer-footer">
      <div className="composer-tools">
        {children}
        {hasBoard && (
          <>
            <input
              ref={fileInput}
              type="file"
              multiple
              className="composer-file-input"
              onChange={(e) => void onFilesSelected(e)}
            />
            <button
              type="button"
              className="composer-tool-btn"
              disabled={pending || !canAttach}
              onClick={() => fileInput.current?.click()}
            >
              <PaperclipIcon width={14} height={14} /> Attach
            </button>
          </>
        )}
        <button
          type="button"
          className="composer-tool-btn"
          aria-pressed={showLabels}
          onClick={(event) => {
            const form = event.currentTarget.form;
            flushSync(onToggleLabels);
            if (!showLabels && event.detail === 0)
              form?.querySelector<HTMLInputElement>('input[name="labels"]')?.focus();
          }}
        >
          <TagIcon width={14} height={14} /> Labels
        </button>
        {hasBoard && !isTask && (
          <>
            <SendLaterButton {...sendLater} disabled={pending || uploading || !canAttach} />
            <MentionAlertsButton />
          </>
        )}
      </div>
      <span className="composer-hint">⌘↵ to {isTask ? "create" : "post"}</span>
      <Button type="submit" pending={pending} disabled={uploading || !canSubmit}>
        {pending ? (isTask ? "Creating…" : "Posting…") : (submitLabel ?? (isTask ? "Create task" : "Post"))}
      </Button>
    </div>
  );
}
