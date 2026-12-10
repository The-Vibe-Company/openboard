import { MESSAGE_TEXT_MAX } from "@openboard/contract";
import type { TaskActor } from "../api/tasks.ts";
import { markdownCodeRanges } from "../markdown.ts";

export type MentionTrigger = { start: number; end: number; query: string };

const SEG = "[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?";
const TYPABLE_HANDLE = new RegExp(`^${SEG}(?:/${SEG})?$`, "i");
const TRIGGER_RE = /(?:^|[^\p{L}\p{N}_@./-])@([\p{L}\p{N}._/-]*)$/u;
const REWRITE_RE = new RegExp(
  String.raw`(?<!\x60)(\x60+)(?!\x60).+?(?<!\x60)\1(?!\x60)|(?<![\w@.-])@\[[^\]\s]+\]|` +
    `(?<![\\w@.-])@(${SEG}(?:/${SEG})?)(?!:\\S|[a-z0-9_/-]|\\.(?=[a-z0-9]))`,
  "gi",
);

export const isTypableHandle = (handle: string): boolean => TYPABLE_HANDLE.test(handle);

function insideCode(text: string, pos: number): boolean {
  if (markdownCodeRanges(text).some((r) => pos >= r.start && pos < r.end)) return true;
  let open = 0;
  for (const { 0: ticks } of text.slice(text.lastIndexOf("\n", Math.max(0, pos - 1)) + 1, pos).matchAll(/`+/g)) {
    open = open === 0 ? ticks.length : ticks.length === open ? 0 : open;
  }
  return open > 0;
}

export function findMentionTrigger(text: string, start: number, end = start): MentionTrigger | null {
  if (start !== end || start < 1 || start > text.length) return null;
  if (start < text.length && /^[\p{L}\p{N}_/-]/u.test(text.slice(start))) return null;
  const match = TRIGGER_RE.exec(text.slice(text.lastIndexOf("\n", start - 1) + 1, start));
  if (!match) return null;
  const query = match[1] ?? "";
  const at = start - query.length - 1;
  return insideCode(text, at) ? null : { start: at, end: start, query };
}

export function mentionRank(actor: Pick<TaskActor, "handle" | "name">, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 3;
  const handle = actor.handle.toLowerCase();
  if (handle.startsWith(q)) return 3;
  const name = actor.name.toLowerCase();
  if (handle.split("/").some((s) => s.startsWith(q)) || name.split(/[\s/_.-]+/).some((w) => w.startsWith(q))) return 2;
  return handle.includes(q) || name.includes(q) ? 1 : 0;
}

export function rankMentionActors(actors: readonly TaskActor[], query: string, limit = 8): TaskActor[] {
  return actors
    .filter((actor) => isTypableHandle(actor.handle))
    .map((actor) => ({ actor, rank: mentionRank(actor, query), handle: actor.handle.toLowerCase() }))
    .filter(({ rank }) => rank > 0)
    .sort((a, b) => b.rank - a.rank || a.handle.localeCompare(b.handle) || a.actor.id.localeCompare(b.actor.id))
    .slice(0, limit)
    .map(({ actor }) => actor);
}

export function applyMentionSelection(text: string, trigger: MentionTrigger, handle: string) {
  const after = text.slice(trigger.end);
  const value = `${text.slice(0, trigger.start)}@${handle}${after.startsWith(" ") ? "" : " "}${after}`;
  return { value, caret: trigger.start + handle.length + 2 };
}

export function rewritePickedMentions(text: string, picked: ReadonlyMap<string, string>): string {
  if (picked.size === 0) return text;
  const ranges = markdownCodeRanges(text);
  let i = 0;
  const rewritten = text.replace(
    REWRITE_RE,
    (written: string, _ticks: string | undefined, handle: string | undefined, offset: number) => {
      if (handle === undefined) return written;
      while ((ranges[i]?.end ?? Infinity) <= offset) i++;
      const range = ranges[i];
      if (range && offset >= range.start) return written;
      const id = picked.get(handle.toLowerCase());
      return id && /^[^\]\s]+$/.test(id) ? `@[${id}]` : written;
    },
  );
  return rewritten.length <= MESSAGE_TEXT_MAX ? rewritten : text;
}
