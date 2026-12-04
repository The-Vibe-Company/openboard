import { type Ref, useState } from "react";
import { EditIcon, SmileIcon, TagIcon, TrashIcon } from "../ui/index.ts";
import { copyText } from "./ConnectionSnippets.tsx";
import type { ActiveTool } from "./MessageActions.tsx";
export function MessageViewToolbar({
  text,
  id,
  tool,
  canInteract,
  busy,
  editButton,
  onToggle,
  onDelete,
}: {
  text?: string;
  id: string;
  tool: ActiveTool;
  canInteract: boolean;
  busy: boolean;
  editButton: Ref<HTMLButtonElement>;
  onToggle: (next: NonNullable<ActiveTool>) => void;
  onDelete: () => void;
}) {
  const [status, setStatus] = useState("");
  function button(label: string, onClick: () => void, Icon?: typeof SmileIcon, name?: NonNullable<ActiveTool>) {
    return (
      <button
        type="button"
        ref={name === "edit" ? editButton : undefined}
        className="message-tool-btn"
        aria-label={label}
        title={Icon ? label : undefined}
        aria-expanded={name ? tool === name : undefined}
        data-danger={label === "Delete message" || undefined}
        aria-disabled={Icon ? busy : undefined}
        onClick={() => {
          if (!Icon || !busy) onClick();
        }}
      >
        {Icon ? <Icon width={14} height={14} /> : label}
      </button>
    );
  }
  return (
    <div className="message-toolbar" data-active={tool !== null}>
      {canInteract && (
        <>
          {button("Add reaction", () => onToggle("react"), SmileIcon, "react")}
          {button("Manage labels", () => onToggle("label"), TagIcon, "label")}
          {button("Edit message", () => onToggle("edit"), EditIcon, "edit")}
          {button("Delete message", onDelete, TrashIcon)}
        </>
      )}
      {text !== undefined && button("Copy text", () => void copyText(text, "Message text", setStatus))}
      {button("Copy ID", () => void copyText(`#${id}`, "Message ID", setStatus))}
      <span role="status">{status}</span>
    </div>
  );
}
