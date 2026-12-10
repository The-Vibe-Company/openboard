import { findBlockFences } from "@openboard/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, Fragment, memo, useCallback, useMemo, useRef, useState } from "react";
import { boardKeys } from "../api/board.ts";
import { browserClient } from "../api/client.ts";
import { taskActorsQuery } from "../api/tasks.ts";
import { type ThreadMessage, threadKeys } from "../api/thread.ts";
import { type ActorHandles, markdownCodeRanges, renderMarkdown } from "../markdown.ts";
import { Avatar, Button, Textarea } from "../ui/index.ts";
import { BlockView } from "./BlockView.tsx";
import { emojiGlyph } from "./EmojiGlyph.ts";
import { type ActiveTool, MessageLabelTool, MessageReactTool } from "./MessageActions.tsx";
import { MessageViewToolbar } from "./MessageViewToolbar.tsx";
import "./MessageView.css";
import "./markdown.css";

type Board = { org: string; board: string };
const INLINE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"];
const INLINE_VIDEO_TYPES = ["video/mp4", "video/webm"];

function matchesBlock(
  block: unknown,
  id: string,
): block is { schema: string; version: number; data: Record<string, unknown> } {
  if (!block || typeof block !== "object" || !("schema" in block) || !("version" in block) || !("data" in block))
    return false;
  const { schema, version, data } = block;
  return (
    typeof schema === "string" &&
    typeof version === "number" &&
    id === `${schema}@${version}` &&
    data !== null &&
    typeof data === "object" &&
    !Array.isArray(data)
  );
}

type MessageBody = Pick<ThreadMessage, "text" | "mentions" | "blocks">;

function messageBody({ text, mentions, blocks }: MessageBody, board: Board, actors?: ActorHandles) {
  if (!blocks?.length) return renderMarkdown(text, mentions, actors);
  const fences = findBlockFences(text);
  if (fences.length !== blocks.length) return renderMarkdown(text, mentions, actors);
  const code = markdownCodeRanges(text);
  let codeIndex = 0;
  const parts = [];
  let cursor = 0;
  for (const [index, { id, source, start, end, closed }] of fences.entries()) {
    const block = blocks[index];
    while ((code[codeIndex]?.end ?? Infinity) <= start) codeIndex++;
    const range = code[codeIndex];
    if (!closed || !matchesBlock(block, id) || (range && range.start < start)) continue;
    parts.push(
      <Fragment key={start}>
        {renderMarkdown(text.slice(cursor, start), mentions, actors)}
        <BlockView id={id} data={block.data} source={source} board={board} />
      </Fragment>,
    );
    cursor = end;
  }
  return [...parts, <Fragment key={text.length}>{renderMarkdown(text.slice(cursor), mentions, actors)}</Fragment>];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function attachmentHref(board: Board, id: string): string {
  return `/api/${encodeURIComponent(board.org)}/${encodeURIComponent(board.board)}/attachments/${encodeURIComponent(id)}`;
}

type MessageActor = { principal?: string; csrf?: string };

function useMessageActions(
  board: Board,
  message: ThreadMessage,
  { principal, csrf }: MessageActor,
  focusEdit: () => void,
) {
  const queryClient = useQueryClient();
  const [tool, setTool] = useState<ActiveTool>(null);
  const [editText, setEditText] = useState(message.text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canInteract = Boolean(csrf && !message.deleted);
  const client = () => browserClient(window.location.origin, { ...board, csrf });

  async function mutate(work: () => Promise<void>): Promise<boolean> {
    if (!csrf || busy) return false;
    setBusy(true);
    setError("");
    try {
      await work();
      setTool(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: threadKeys.all(board) }),
        queryClient.invalidateQueries({ queryKey: boardKeys.threads(board) }),
      ]);
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Action failed.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return {
    tool,
    setTool,
    editText,
    setEditText,
    busy,
    error,
    canInteract,
    toggleReaction: (emoji: string) => {
      const remove = principal ? (message.reactions[emoji] ?? []).includes(principal) : false;
      return mutate(async () => {
        await client().reactToMessage({ id: message.id, emoji, ...(remove ? { remove: true } : {}) });
      });
    },
    setLabel: (key: string, value: string) =>
      mutate(async () => {
        await client().labelMessage({
          id: message.id,
          ...(value === "" ? { unset: [key] } : { set: { [key]: value } }),
        });
      }),
    saveEdit: (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!editText.trim()) return;
      const form = event.currentTarget;
      void mutate(async () => {
        await client().editMessage({ id: message.id, text: editText });
        if (form.contains(form.ownerDocument.activeElement)) focusEdit();
      });
    },
    deleteMsg: () => {
      if (!window.confirm("Delete this message?")) return;
      void mutate(async () => {
        await client().deleteMessage({ id: message.id });
      });
    },
  };
}

export const MessageView = memo(function MessageView({
  message,
  board,
  principal,
  csrf,
}: { message: ThreadMessage; board: Board } & MessageActor) {
  const editButton = useRef<HTMLButtonElement>(null);
  const actions = useMessageActions(board, message, { principal, csrf }, () => editButton.current?.focus());
  const kind = message.author?.kind;
  const author = message.author?.name ?? message.from ?? message.by.profile ?? message.by.actor;

  return (
    <article className="thread-message">
      <header>
        <Avatar name={author} />
        <strong>{author}</strong>
        {(kind === "agent" || kind === "workflow") && <span className="thread-message-kind">{kind}</span>}
        <time dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleString()}</time>
        {message.editedAt && (
          <span className="message-edited" title={new Date(message.editedAt).toLocaleString()}>
            edited
          </span>
        )}
        <MessageViewToolbar
          id={message.id}
          text={message.deleted ? undefined : message.text}
          tool={actions.tool}
          canInteract={actions.canInteract}
          busy={actions.busy}
          editButton={editButton}
          onToggle={(next) => {
            if (next === "edit") actions.setEditText(message.text);
            actions.setTool((cur) => (cur === next ? null : next));
          }}
          onDelete={actions.deleteMsg}
        />
      </header>
      <MessageContent
        message={message}
        board={board}
        editing={actions.tool === "edit"}
        editText={actions.editText}
        busy={actions.busy}
        onEditText={actions.setEditText}
        onCancelEdit={() => {
          actions.setTool(null);
          editButton.current?.focus();
        }}
        onSubmitEdit={actions.saveEdit}
      />
      {actions.tool === "react" && <MessageReactTool busy={actions.busy} onReact={actions.toggleReaction} />}
      {actions.tool === "label" && (
        <MessageLabelTool busy={actions.busy} onLabel={actions.setLabel} onClose={() => actions.setTool(null)} />
      )}
      {actions.error && (
        <div className="message-action-error" role="alert">
          {actions.error}
        </div>
      )}
      <MessageAttachments board={board} attachments={message.deleted ? [] : message.attachments} />
      <MessageMeta
        board={board}
        principal={principal}
        labels={Object.entries(message.labels)}
        reactions={Object.entries(message.reactions)}
        canInteract={actions.canInteract}
        busy={actions.busy}
        onToggleReaction={actions.toggleReaction}
      />
    </article>
  );
});

function MessageContent({
  message,
  board,
  editing,
  editText,
  busy,
  onEditText,
  onCancelEdit,
  onSubmitEdit,
}: {
  message: ThreadMessage;
  board: Board;
  editing: boolean;
  editText: string;
  busy: boolean;
  onEditText: (value: string) => void;
  onCancelEdit: () => void;
  onSubmitEdit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const { text, mentions, blocks, revision, deleted } = message;
  const needsActors = !deleted && text.includes("@[");
  const { data } = useQuery(taskActorsQuery(board, needsActors));
  const actors = needsActors ? data : undefined;
  const body = useMemo(
    () => <Fragment key={revision}>{deleted ? null : messageBody({ text, mentions, blocks }, board, actors)}</Fragment>,
    [text, mentions, blocks, revision, deleted, board, actors],
  );
  const focusEdit = useCallback((field: HTMLTextAreaElement | null) => field?.focus(), []);
  if (editing) {
    return (
      <form className="message-inline-panel" onSubmit={onSubmitEdit}>
        <Textarea
          ref={focusEdit}
          rows={3}
          aria-label="Edit message text"
          value={editText}
          readOnly={busy}
          onChange={(event) => onEditText(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (busy || event.nativeEvent.isComposing) return;
            if (event.key === "Escape") {
              event.preventDefault();
              onCancelEdit();
            } else if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <Button type="submit" size="small" aria-busy={busy} aria-disabled={busy} disabled={!editText.trim()}>
          Save
        </Button>
        <Button type="button" size="small" variant="secondary" disabled={busy} onClick={onCancelEdit}>
          Cancel
        </Button>
      </form>
    );
  }
  if (message.deleted) {
    return (
      <p>
        <em>Message deleted</em>
      </p>
    );
  }
  return <div className="thread-message-text">{body}</div>;
}

function MessageAttachments({ board, attachments }: { board: Board; attachments: ThreadMessage["attachments"] }) {
  if (attachments.length === 0) return null;
  return (
    <ul className="thread-message-attachments" aria-label="Attachments">
      {attachments.map((file) => {
        const href = attachmentHref(board, file.id);
        const type = file.type.toLowerCase();
        const inlineImage = INLINE_IMAGE_TYPES.includes(type);
        const inlineVideo = INLINE_VIDEO_TYPES.includes(type);
        return (
          <li key={file.id} className="attachment-item">
            {inlineImage && (
              <a className="attachment-preview" href={href} target="_blank" rel="noopener noreferrer">
                <img src={href} alt={file.name} loading="lazy" />
              </a>
            )}
            {inlineVideo && (
              // biome-ignore lint/a11y/useMediaCaption: Attachments have no associated caption track.
              <video className="attachment-preview" src={href} controls preload="metadata" playsInline />
            )}
            <a className="attachment-chip" href={href} download={file.name}>
              <span className="attachment-name">{file.name}</span>
              <span className="attachment-size">{formatBytes(file.size)}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

function MessageMeta({
  board,
  principal,
  labels,
  reactions,
  canInteract,
  busy,
  onToggleReaction,
}: {
  board: Board;
  principal?: string;
  labels: [string, string][];
  reactions: [string, string[]][];
  canInteract: boolean;
  busy: boolean;
  onToggleReaction: (emoji: string) => Promise<boolean>;
}) {
  const { data: people } = useQuery(taskActorsQuery(board, reactions.length > 0));
  return (
    <>
      {labels.length > 0 && (
        <ul className="thread-message-metadata" aria-label="Labels">
          {labels.map(([key, value]) => (
            <li key={key} className="message-label" title={`${key}=${value}`}>
              {`${key}=${value}`}
            </li>
          ))}
        </ul>
      )}
      {reactions.length > 0 && (
        <ul className="thread-message-metadata" aria-label="Reactions">
          {reactions.map(([emoji, actors]) => {
            const mine = principal !== undefined && actors.includes(principal);
            const names = actors.map((actor) => people?.get(actor)?.name ?? actor).join(", ");
            const caption = `${emojiGlyph(emoji)} ${actors.length}`;
            return (
              <li key={emoji} className={mine ? "mine" : undefined} title={names}>
                {canInteract ? (
                  <button
                    type="button"
                    className="message-reaction-chip"
                    title={names}
                    aria-label={`${emoji}, ${actors.length}: ${names}`}
                    aria-pressed={mine}
                    disabled={busy}
                    onClick={() => void onToggleReaction(emoji)}
                  >
                    {caption}
                  </button>
                ) : (
                  caption
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
