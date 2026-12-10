import { useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { boardKeys } from "../api/board.ts";
import { browserClient } from "../api/client.ts";
import { Button, ClockIcon, Input } from "../ui/index.ts";
import type { Board, Uploaded } from "./ComposerHelpers.ts";
import { rewritePickedMentions } from "./composer-mentions.ts";

export type ScheduleTimingInput = { inDuration: string; atLocal: string; every: string; times: string };

export function updateScheduleTiming(input: ScheduleTimingInput, field: keyof ScheduleTimingInput, value: string) {
  return { ...input, [field]: value, ...(field === "every" && !value.trim() ? { times: "" } : {}) };
}

export function localDatetimeToIso(v: string): string | null {
  const d = v.trim() ? new Date(v.trim()) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
}
export function buildScheduleTiming(input: ScheduleTimingInput) {
  const every = input.every.trim();
  const times = every && input.times.trim() ? Number(input.times.trim()) : undefined;
  if (times !== undefined && (!Number.isSafeInteger(times) || times < 1)) throw new Error("Max runs must be positive.");
  const rep = { ...(every ? { every } : {}), ...(times ? { times } : {}) };
  if (input.atLocal.trim()) {
    const at = localDatetimeToIso(input.atLocal);
    if (!at) throw new Error("Choose a valid date and time.");
    return { at, ...rep };
  }
  const inDur = input.inDuration.trim();
  if (!inDur && !every) throw new Error("Enter a delay (e.g. 15m), send-at time, or repeat interval.");
  return { ...(inDur ? { in: inDur } : {}), ...rep };
}
export const SendLaterButton = (p: { show: boolean; disabled: boolean; onToggle: () => void }) => (
  <button type="button" className="composer-tool-btn" aria-pressed={p.show} disabled={p.disabled} onClick={p.onToggle}>
    <ClockIcon width={14} height={14} /> Send later
  </button>
);
const FIELDS = [
  ["inDuration", "Send in", "15m", undefined],
  ["atLocal", "Or send at", undefined, "datetime-local"],
  ["every", "Repeat every", "e.g. 1h, 1d", undefined],
  ["times", "Max runs", "e.g. 5", undefined],
] as const;
type Target = {
  uploadBoard?: Board & { csrf: string };
  channel: string;
  text: string;
  picked?: { current: ReadonlyMap<string, string> };
  files: readonly Uploaded[];
  canSubmit: boolean;
  uploading: boolean;
  pending: boolean;
  clear: () => void;
  setStatus: (s: string | null) => void;
};

export function SendLaterPopover(p: {
  s: Target;
  replyTo?: string;
  labels?: Record<string, string>;
  onScheduled?: () => Promise<void> | void;
  onClose: () => void;
}) {
  const id = useId();
  const qc = useQueryClient();
  const [f, setF] = useState<ScheduleTimingInput>({ inDuration: "15m", atLocal: "", every: "", times: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dis = !p.s.canSubmit || p.s.uploading || p.s.pending;
  async function submit() {
    if (!p.s.uploadBoard || dis || busy) return;
    setBusy(true);
    setError("");
    try {
      await browserClient(window.location.origin, p.s.uploadBoard).createSchedule({
        ...(p.replyTo ? { re: p.replyTo } : { channel: p.s.channel }),
        text: p.s.picked ? rewritePickedMentions(p.s.text, p.s.picked.current) : p.s.text,
        ...(p.s.files.length ? { attachments: p.s.files.map((x) => x.id) } : {}),
        ...(p.labels ? { labels: p.labels } : {}),
        ...buildScheduleTiming(f),
      });
      await qc.invalidateQueries({ queryKey: boardKeys.schedules(p.s.uploadBoard) });
      p.s.clear();
      p.onClose();
      p.s.setStatus("Message scheduled.");
      await p.onScheduled?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not schedule message.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="send-later-panel" aria-label="Send later">
      <div className="composer-extras">
        {FIELDS.map(([k, label, ph, type]) => (
          <div key={k}>
            <label htmlFor={`${id}-${k}`}>{label}</label>
            <Input
              id={`${id}-${k}`}
              type={type}
              placeholder={ph}
              value={f[k]}
              disabled={busy || (k === "inDuration" && Boolean(f.atLocal.trim())) || (k === "times" && !f.every.trim())}
              onChange={({ currentTarget: { value } }) => setF((c) => updateScheduleTiming(c, k, value))}
            />
          </div>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <div className="composer-tools">
        <Button type="button" size="small" pending={busy} disabled={dis} onClick={() => void submit()}>
          Schedule send
        </Button>
        <Button type="button" size="small" variant="secondary" disabled={busy} onClick={p.onClose}>
          Cancel
        </Button>
      </div>
    </section>
  );
}
