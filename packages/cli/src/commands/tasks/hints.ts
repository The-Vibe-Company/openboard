import type { NextStep } from "@openboard/contract";
import { shellWord } from "../../output.ts";
import { Misuse } from "../index.ts";

/** A client-side misuse error carrying actionable `next` commands for both text and `--json` output. */
export class GuidedMisuse extends Misuse {
  readonly next: readonly NextStep[];

  constructor(message: string, next: readonly NextStep[]) {
    super(message);
    this.next = next;
  }
}

const PLACEHOLDERS = new Set(["<id>", "<text>", "<emoji>", "<k=v>..."]);

/** Format one `next` step argument, keeping known placeholder tokens unquoted and shell-quoting values. */
export function formatStepArg(word: string): string {
  return PLACEHOLDERS.has(word) ? word : shellWord(word);
}

interface ThreadVerbSpec {
  readonly command: string;
  readonly placeholders: readonly string[];
  readonly interceptBare?: boolean;
}

const THREAD_VERBS: Readonly<Record<string, ThreadVerbSpec>> = Object.freeze({
  reply: { command: "reply", placeholders: ["<text>"], interceptBare: true },
  comment: { command: "reply", placeholders: ["<text>"], interceptBare: true },
  read: { command: "read", placeholders: [] },
  edit: { command: "edit", placeholders: ["<text>"] },
  react: { command: "react", placeholders: ["<emoji>"] },
  label: { command: "label", placeholders: ["<k=v>..."] },
  delete: { command: "delete", placeholders: [] },
});

/** Options of `ob tasks` that consume a following argument value, so `ob tasks label --state all` stays a channel listing. */
const LIST_TASKS_VALUE_FLAGS = new Set([
  "--state",
  "--label",
  "--by",
  "--owner",
  "--for",
  "--needs",
  "--after",
  "--limit",
]);

function firstTaskTarget(words: readonly string[], optionsEnd: number): string | undefined {
  for (let at = 2; at < words.length; at++) {
    const word = words[at] ?? "";
    if (at < optionsEnd) {
      if (LIST_TASKS_VALUE_FLAGS.has(word)) {
        at += 1;
        continue;
      }
      if (word.startsWith("-")) continue;
    }
    return word;
  }
  return undefined;
}

/** Detect `ob tasks <thread-verb> ...` before `ob tasks` parses it as a channel listing. */
export function taskThreadVerbHint(
  commandWords: readonly string[],
  words: readonly string[],
): GuidedMisuse | undefined {
  if (commandWords[0] !== "tasks" || commandWords.length < 2) return undefined;
  const verb = commandWords[1] ?? "";
  const spec = Object.hasOwn(THREAD_VERBS, verb) ? THREAD_VERBS[verb] : undefined;
  if (!spec) return undefined;
  const rawTarget = firstTaskTarget(words, commandWords.length);
  if (rawTarget === undefined && !spec.interceptBare) return undefined;
  const stripped = rawTarget?.replace(/^#/, "") ?? "";
  const target = stripped || "<id>";
  const message = `a task is a thread; ob ${spec.command} works on it directly instead of ob tasks ${verb}`;
  const next: NextStep[] = [
    { kind: "run", argv: ["ob", spec.command, target, ...spec.placeholders] },
    { kind: "run", argv: ["ob", "help", spec.command] },
  ];
  return new GuidedMisuse(message, next);
}

/** Refuse new-thread-only inputs when `ob tasks create` targets an existing thread ID. */
export function guardExistingThreadTaskCreate(parsed: Readonly<Record<string, unknown>>): void {
  const fromRe = typeof parsed.re === "string" ? parsed.re : undefined;
  const fromNumericChannel =
    fromRe === undefined &&
    typeof parsed.channel === "string" &&
    /^#?\d+$/.test(parsed.channel) &&
    typeof parsed.text === "string"
      ? parsed.channel.replace(/^#/, "")
      : undefined;
  const id = fromRe ?? fromNumericChannel;
  if (id === undefined) return;

  const refused: string[] = [];
  if (fromNumericChannel !== undefined) refused.push("text");
  if (parsed.labels !== undefined) refused.push("--label");
  if (parsed.noSync === true) refused.push("--no-sync");
  if (parsed.id !== undefined) refused.push("--idempotency-key");
  if (Array.isArray(parsed.attachments) && parsed.attachments.length > 0) refused.push("--attach");
  if (parsed.schema !== undefined) refused.push("--schema");
  if (parsed.single === true) refused.push("--single");
  if (refused.length === 0) return;

  const verb = refused.length === 1 ? "requires" : "require";
  const message = `${refused.join(", ")} ${verb} a new task thread; #${id} is an existing thread`;
  const next: NextStep[] = [{ kind: "run", argv: ["ob", "tasks", "create", id] }];
  if (parsed.labels && typeof parsed.labels === "object") {
    const labels = Object.entries(parsed.labels as Record<string, string>).map(([key, value]) => `${key}=${value}`);
    if (labels.length > 0) next.push({ kind: "run", argv: ["ob", "label", id, ...labels] });
  }
  throw new GuidedMisuse(message, next);
}
