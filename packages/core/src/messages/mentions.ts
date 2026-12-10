import { MESSAGE_TEXT_MAX, type Mention, type MentionActor } from "@openboard/contract";

import { findBlocks } from "../schemas/blocks.ts";

const name = "[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?";

type MentionToken = { at: number; written: string; handle?: string; actor?: string };

function* mentionTokens(text: string): Generator<MentionToken, void> {
  const tokens = new RegExp(
    "```[\\s\\S]*?```|`[^`\\n]*`|(?<![\\w@.-])@\\[|" +
      `(?<![\\w@.-])@(${name}(?:/${name})?)(?!:\\S|[a-z0-9_/-]|\\.(?=[a-z0-9]))`,
    "gi",
  );
  const delimiter = /[\]\s]/g;
  let end = 0;
  for (let match = tokens.exec(text); match; match = tokens.exec(text)) {
    const [written, handle] = match;
    const at = match.index;
    if (handle !== undefined) yield { at, written, handle };
    if (written !== "@[") continue;

    const start = tokens.lastIndex;
    // Reuse the first delimiter across openers in the same run, even when the run is unclosed.
    if (end < start) {
      delimiter.lastIndex = start;
      end = delimiter.exec(text)?.index ?? text.length;
    }
    if (end === start || text[end] !== "]") continue;
    tokens.lastIndex = end + 1;
    yield { at, written: text.slice(at, end + 1), actor: text.slice(start, end) };
  }
}

function replaceMentions(text: string, replace: (token: MentionToken) => string): string {
  let result = "";
  let offset = 0;
  for (const token of mentionTokens(text)) {
    const replacement = replace(token);
    if (replacement === token.written) continue;
    result += text.slice(offset, token.at) + replacement;
    offset = token.at + token.written.length;
  }
  return result + text.slice(offset);
}

function outsideBlocks(text: string) {
  let blocks: ReturnType<typeof findBlocks> | undefined;
  let index = 0;
  return (offset: number) => {
    blocks ??= findBlocks(text);
    let block = blocks[index];
    while (block && block.end <= offset) block = blocks[++index];
    return !block || offset < block.start;
  };
}

export function mentionedHandles(text: string): ReadonlySet<string> {
  const outside = outsideBlocks(text);
  const handles = new Set<string>();
  for (const { handle, at } of mentionTokens(text)) {
    if (handle !== undefined && outside(at)) handles.add(handle.toLowerCase());
  }
  return handles;
}

export function referencesActor(text: string, actor: string): boolean {
  const outside = outsideBlocks(text);
  for (const token of mentionTokens(text)) {
    if (token.actor === actor && outside(token.at)) return true;
  }
  return false;
}

/** Hide explicit references to other actors when showing text to a blind writer. */
export function redactActorMentions(text: string, own: string): string {
  const outside = outsideBlocks(text);
  return replaceMentions(text, ({ written, actor, at }) =>
    actor !== undefined && actor !== own && outside(at) ? "@…" : written,
  );
}

function actorsByHandle(actors: readonly MentionActor[], handles: ReadonlySet<string>) {
  const exact = new Map<string, MentionActor[]>();
  const qualified = new Map<string, MentionActor[]>();
  for (const { id, name, handle } of actors) {
    if (!/^[^\]\s]+$/.test(id)) continue;
    const actor = { id, name, handle };
    const key = handle.toLowerCase();
    const slash = key.indexOf("/");
    if (handles.has(key)) collect(exact, key, actor);
    if (slash >= 0 && handles.has(key.slice(slash + 1))) collect(qualified, key.slice(slash + 1), actor);
  }
  return { exact, qualified };
}

function collect(index: Map<string, MentionActor[]>, key: string, actor: MentionActor) {
  const matches = index.get(key);
  if (matches) matches.push(actor);
  else index.set(key, [actor]);
}

/** A candidate losing its visibility proof must never make another candidate the unique match. */
export function safeMentionHandles(
  handles: ReadonlySet<string>,
  candidates: readonly MentionActor[],
  invalidated: ReadonlySet<string>,
): ReadonlySet<string> {
  if (invalidated.size === 0) return handles;
  const safe = new Set(handles);
  for (const { id, handle } of candidates) {
    if (!invalidated.has(id)) continue;
    const key = handle.toLowerCase();
    safe.delete(key);
    safe.delete(key.slice(key.indexOf("/") + 1));
  }
  return safe;
}

export type SettledMentions = { text: string; mentions: Mention[] };

/** Resolve each distinct handle once, in prose order, while rewriting every occurrence. */
export function settleMentions(
  text: string,
  handles: ReadonlySet<string>,
  actors: readonly MentionActor[],
  threadWriters?: ReadonlySet<string>,
): SettledMentions {
  const { exact, qualified } = actorsByHandle(actors, handles);
  const found = new Map<string, Mention>();
  const outside = outsideBlocks(text);
  const settled = replaceMentions(text, ({ written, handle, at }) => {
    if (handle === undefined || !outside(at)) return written;
    const key = handle.toLowerCase();
    let mention = found.get(key);
    if (!mention) {
      const matches = exact.get(key) ?? [];
      const inThread = matches.filter((actor) => threadWriters?.has(actor.id));
      const actor = (matches.length === 1 ? matches[0] : inThread.length === 1 ? inThread[0] : null) ?? null;
      mention = { written, actor, candidates: actor ? [] : matches.length ? matches : (qualified.get(key) ?? []) };
      found.set(key, mention);
    }
    return mention.actor ? `@[${mention.actor.id}]` : written;
  });
  const mentions = [...found.values()];
  if (settled.length <= MESSAGE_TEXT_MAX) return { text: settled, mentions };
  return {
    text,
    mentions: mentions.map((mention) =>
      mention.actor ? { ...mention, actor: null, candidates: [mention.actor] } : mention,
    ),
  };
}
