import type { Channel } from "@openboard/contract";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { BoardError } from "@the-vibe-company/openboard";
import { useEffect, useId, useRef, useState } from "react";
import { boardErrorText, channelManageQuery, channelsQuery, useChannelLifecycle } from "../api/board.ts";
import { sessionQuery } from "../api/session.ts";
import { ArchiveIcon, Button, EllipsisIcon, Input } from "../ui/index.ts";
import { Switcher } from "./Switcher.tsx";

type Board = { org: string; board: string };

export function ChannelLifecycle({ board, channel }: { board: Board; channel: Channel }) {
  const { path, archivedAt } = channel;
  const { data: session } = useQuery(sessionQuery);
  const { data: canManage } = useQuery(channelManageQuery(board, path, session?.person?.principal));
  const manager = session?.signedIn && session.csrf && canManage;
  const change = useChannelLifecycle(board, path, session?.csrf ?? undefined);
  const [confirming, setConfirming] = useState(false);
  const navigate = useNavigate({ from: "/$org/$board/" });
  const cache = useQueryClient();

  const toggleArchive = () =>
    navigate({ search: (current) => ({ ...current, channel: path }), replace: true, resetScroll: false }).then(() =>
      change.mutate(archivedAt ? "unarchive" : "archive"),
    );
  async function remove() {
    const deleted = await change.mutateAsync("delete").then(
      () => true,
      () => false,
    );
    if (!deleted) return;
    setConfirming(false);
    const next = cache.getQueryData(channelsQuery(board).queryKey)?.channels.find((item) => item.path !== path);
    await navigate({ to: "/$org/$board", params: board, search: next ? { channel: next.path } : {}, replace: true });
  }

  return (
    <>
      {manager && (
        <Switcher label="Channel actions" trigger={<EllipsisIcon />} alignEnd>
          <Button
            variant="tertiary"
            disabled={change.isPending}
            onClick={(event) => {
              event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
              void toggleArchive();
            }}
          >
            {archivedAt ? "Unarchive channel" : "Archive channel"}
          </Button>
          <Button
            variant="tertiary"
            className="channel-danger-action"
            disabled={change.isPending}
            onClick={(event) => {
              event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
              change.reset();
              setConfirming(true);
            }}
          >
            Delete channel…
          </Button>
        </Switcher>
      )}
      {archivedAt && (
        <div className="channel-archived-banner">
          <span>
            <ArchiveIcon /> This channel is archived and read-only.
          </span>
          {manager && (
            <Button size="small" variant="secondary" pending={change.isPending} onClick={() => void toggleArchive()}>
              Unarchive
            </Button>
          )}
        </div>
      )}
      {change.variables !== "delete" && <ChannelActionError error={change.error} />}
      {confirming && manager && (
        <DeleteChannelDialog
          {...{ channel }}
          pending={change.isPending}
          error={change.error}
          onClose={() => setConfirming(false)}
          onDelete={() => void remove()}
        />
      )}
    </>
  );
}

function ChannelActionError({ error }: { error: Error | null }) {
  return (
    error && (
      <p className="channel-action-error" role="alert">
        {boardErrorText(error)} {error instanceof BoardError && error.hint}
      </p>
    )
  );
}

function DeleteChannelDialog({
  channel,
  pending,
  error,
  onClose,
  onDelete,
}: {
  channel: Channel;
  pending: boolean;
  error: Error | null;
  onClose: () => void;
  onDelete: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const description = useId();
  const confirmation = useId();
  const [typed, setTyped] = useState("");
  const { path, threads = 0, messages = 0 } = channel;
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      className="channel-delete-dialog"
      ref={dialog}
      aria-labelledby={title}
      aria-describedby={description}
      onCancel={(event) => {
        event.preventDefault();
        if (!pending) onClose();
      }}
    >
      <h2 id={title}>Delete channel?</h2>
      <p id={description}>
        Permanently delete <strong>{path}</strong> with {threads} {threads === 1 ? "thread" : "threads"} and {messages}{" "}
        {messages === 1 ? "message" : "messages"}. This action cannot be undone.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (typed === path && !pending) onDelete();
        }}
      >
        <label htmlFor={confirmation}>Type the exact channel path to confirm.</label>
        <Input
          id={confirmation}
          value={typed}
          readOnly={pending}
          onChange={(event) => setTyped(event.currentTarget.value)}
          autoComplete="off"
          spellCheck={false}
        />
        <ChannelActionError error={error} />
        <div className="channel-delete-actions">
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="danger" pending={pending} disabled={typed !== path}>
            Delete channel
          </Button>
        </div>
      </form>
    </dialog>
  );
}
