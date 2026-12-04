import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { browserClient } from "../api/client.ts";
import { sessionQuery } from "../api/session.ts";
import { Button, Field, Input, Textarea } from "../ui/index.ts";
import { parseLabelInput } from "./Composer.tsx";

type Board = { org: string; board: string };
export function NewTaskForm({
  board,
  defaultChannel,
  onCancel,
  onCreated,
}: {
  board: Board;
  defaultChannel: string;
  onCancel: () => void;
  onCreated: () => Promise<void>;
}) {
  const { data: session } = useQuery(sessionQuery);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const taskFields = [
    ["channel", "Channel", defaultChannel],
    ["labels", "Labels (key=value)"],
    ["needs", "Depends on (task IDs)"],
    ["for", "Assign to profile"],
  ] as const;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !session?.csrf) return;
    const fields = new FormData(event.currentTarget);
    const field = (name: string) => String(fields.get(name) ?? "").trim();
    const text = String(fields.get("text") ?? "");
    if (!text.trim()) return;
    const needs = field("needs")
      .split(/[,\s]+/)
      .map((id) => id.replace(/^#/, ""))
      .filter(Boolean);
    const profile = field("for");
    setBusy(true);
    setError("");
    try {
      await browserClient(window.location.origin, { ...board, csrf: session.csrf }).createTask({
        channel: field("channel") || defaultChannel,
        text,
        labels: parseLabelInput(field("labels")),
        needs,
        for: profile && session.person ? `${session.person.principal}+${profile}` : undefined,
      });
      await onCreated();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create task.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="tasks-new-form" onSubmit={submit}>
      <div className="tasks-new-grid">
        {taskFields.map(([name, label, placeholder]) => (
          <Field key={name} label={label}>
            {(field) => <Input {...field} name={name} disabled={busy} placeholder={placeholder} />}
          </Field>
        ))}
      </div>
      <Field label="Task description">
        {(field) => <Textarea {...field} name="text" rows={3} required disabled={busy} />}
      </Field>
      {error && <p role="alert">{error}</p>}
      <div className="tasks-new-actions">
        <Button type="submit" size="small" pending={busy}>
          Create task
        </Button>
        <Button variant="secondary" size="small" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
