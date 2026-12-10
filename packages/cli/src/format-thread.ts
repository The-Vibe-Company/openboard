import { BoardError, findBlockFences, type Message, type Task } from "@openboard/contract";
import type { Client } from "@the-vibe-company/openboard";
import { authorText, terminalLine, terminalText } from "./output.ts";

function* actorReferences(text: string) {
  const blocks = findBlockFences(text);
  const tokens = /```[\s\S]*?```|`[^`\n]*`|(?<![\w@.-])@\[/g;
  const delimiter = /[\]\s]/g;
  let blockIndex = 0;
  let end = 0;
  for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
    if (match[0] !== "@[") continue;
    const start = tokens.lastIndex;
    // Reuse the first delimiter across openers in the same run, even when the run is unclosed.
    if (end < start) {
      delimiter.lastIndex = start;
      end = delimiter.exec(text)?.index ?? text.length;
    }
    if (end === start || text[end] !== "]") continue;
    tokens.lastIndex = end + 1;
    let block = blocks[blockIndex];
    while (block && block.end <= match.index) block = blocks[++blockIndex];
    if (!block || match.index < block.start) yield { id: text.slice(start, end), at: match.index, end: end + 1 };
  }
}

function shownText(text: string, handles: ReadonlyMap<string, string>): string {
  let rendered = "";
  let at = 0;
  for (const reference of actorReferences(text)) {
    const handle = handles.get(reference.id);
    if (handle === undefined) continue;
    rendered += `${text.slice(at, reference.at)}@${terminalLine(handle)}`;
    at = reference.end;
  }
  return rendered + text.slice(at);
}

/** Prefer handles already included in the thread and only look up references still missing one. */
export async function threadHandles(client: Client, messages: readonly Message[]): Promise<Map<string, string>> {
  const handles = new Map<string, string>();
  const referenced = new Set<string>();
  for (const message of messages) {
    if (message.author?.handle) handles.set(message.by.actor, message.author.handle);
    for (const { actor } of message.mentions ?? []) {
      if (actor?.handle) handles.set(actor.id, actor.handle);
    }
    if (message.deleted) continue;
    for (const { id } of actorReferences(message.text)) referenced.add(id);
  }
  const missing = new Set([...referenced].filter((id) => !handles.has(id)));
  if (!missing.size) return handles;
  try {
    // The current actors operation returns the directory without an ID filter.
    const { actors } = await client.listActors({});
    for (const { id, handle } of actors) {
      if (missing.has(id) && handle) handles.set(id, handle);
    }
  } catch (error) {
    // A directory error should not prevent reading the thread with its original references.
    if (!(error instanceof BoardError)) throw error;
  }
  return handles;
}

function taskDetails(task: Task, principal: string): string {
  const parts: string[] = [task.state];
  if (task.claim) parts.push(`by ${task.claim.actor} until ${task.claim.until}`);
  if (task.needs.length) parts.push(`needs ${task.needs.map((id) => `#${id}`).join(" ")}`);
  if (task.for) parts.push(`for ${task.for}`);
  if (task.owner && task.owner !== principal) parts.push(`owner ${task.owner}`);
  if (task.blocked?.kind) parts.push(task.blocked.kind);
  const note = task.blocked?.reason ?? task.result ?? task.reason;
  if (note) parts.push(note);
  return parts.join(" · ");
}

function blockLine(block: unknown): string {
  if (
    block &&
    typeof block === "object" &&
    "schema" in block &&
    typeof block.schema === "string" &&
    "version" in block &&
    typeof block.version === "number" &&
    "data" in block
  ) {
    return `data ${block.schema}@${block.version} · ${JSON.stringify(block.data)}`;
  }
  return `data ${JSON.stringify(block)}`;
}

export function threadMessage(message: Message, handles: ReadonlyMap<string, string>, indent = ""): string {
  const by = message.author ? authorText(message.author) : message.by.actor;
  const edited = message.editedAt && !message.deleted ? " (edited)" : "";
  const scheduled = message.schedule ? ` · scheduled ${message.schedule.id}` : "";
  const labels = Object.entries(message.labels ?? {}).map(([key, value]) => `${key}=${value}`);
  const heading = `#${message.id}  ${by}${edited}${scheduled}${labels.length ? `  [${labels.join(" ")}]` : ""}`;
  const text = message.deleted ? "(message removed)" : shownText(message.text, handles);
  const details = [
    ...(message.task ? [`task ${taskDetails(message.task, message.by.principal)}`] : []),
    ...(message.attachments ?? []).map(({ id, name, type, size }) => `file ${name} · ${type} · ${size} B · ${id}`),
    ...(!message.deleted ? (message.blocks ?? []).map(blockLine) : []),
    ...Object.entries(message.reactions ?? {}).map(
      ([emoji, actors]) => `:${emoji}: ${actors.map((id) => handles.get(id) ?? id).join(", ")}`,
    ),
  ];
  return [
    indent + terminalLine(heading),
    ...(text
      ? terminalText(text)
          .split("\n")
          .map((line) => `${indent}  ${line}`)
      : []),
    ...details.map((detail) => `${indent}  ${terminalLine(detail)}`),
  ].join("\n");
}
