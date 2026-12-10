import { createElement, isValidElement, type ReactNode } from "react";
import type { ThreadMessage } from "./api/thread.ts";
import { renderTable, tableHeader } from "./markdown-table.ts";

type Mention = NonNullable<ThreadMessage["mentions"]>[number];
export type ActorHandles = ReadonlyMap<string, string | { handle: string }>;

const actorId = String.raw`[^\[\]\s]+`;
const actorReference = String.raw`@\[${actorId}\]`;
const mentionToken = new RegExp(String.raw`@\[(${actorId})\]`, "gu");
const ordinaryAt = String.raw`@(?!\[${actorId}\])`;

const handleName = "[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?";
const bareMention = String.raw`(?<![\w@.-])@(?<handle>${handleName}(?:/${handleName})?)(?!:\S|[a-z0-9_/-]|\.(?=[a-z0-9]))`;

const linkToken = String.raw`(?<image>!?)\[(?<label>(?:${actorReference}|${ordinaryAt}|[^@\[\]\n])+)\]\((?<url>(?:[^()\s]|\([^()\s]*\))+)\)`;

// Keep stored references together inside labels and emphasis, where they can contain delimiters.
const inlineTokens = new RegExp(
  [
    String.raw`<[^<>\n]*>`,
    String.raw`(?<!\x60)(?<ticks>\x60+)(?!\x60)(?<code>.+?)(?<!\x60)\k<ticks>(?!\x60)`,
    String.raw`@\[(?<actor>${actorId})\]`,
    linkToken,
    bareMention,
    String.raw`(?<!~)(?<tildes>~~?)(?!~)(?=\S)(?<strike>[^~\n]*?\S)(?<!~)\k<tildes>(?!~)`,
    String.raw`\*\*(?<bold>[^*\n]+)\*\*`,
    String.raw`(?<![\p{L}\p{N}_])_(?<italic>(?:${actorReference}|${ordinaryAt}|[^@_\n])+)_(?![\p{L}\p{N}_])`,
  ].join("|"),
  "giu",
);

const previewLiterals = /<[^<>]*>|(?<!`)(`+)(?!`)(.+?)(?<!`)\1(?!`)|\uFFFC/g;
const previewLinks = new RegExp(linkToken, "gu");
const previewEmphasis = /\*\*((?:\*(?!\*)|[^*])+?)\*\*|(?<![\p{L}\p{N}_])_([^_]+)_(?![\p{L}\p{N}_])/gu;

export function markdownPreview(text: string, mentions: readonly Mention[] = [], actors?: ActorHandles): string {
  const [firstLine = ""] = text.split(/\r\n?|\n/, 1);
  if (fence(firstLine)) return "";
  const atx = heading(firstLine);
  const line = atx
    ? (atx[2] ?? "").replace(/(?:^|[ \t]+)#+[ \t]*$/, "")
    : firstLine.replace(/^(?:[ \t]*(?:#{1,6}(?:[ \t]+|$)|>[ \t]*|(?:[-*+]|\d{1,9}\.)[ \t]+))+/, "");
  // Emphasis can surround code without interpreting the contents of the code span.
  const literals: string[] = [];
  const masked = line.replace(previewLiterals, (token, _fence: string | undefined, code: string | undefined) => {
    literals.push(code ?? token);
    return `\uFFFC${literals.length - 1}\uFFFC`;
  });
  const captions = masked.replace(previewLinks, (...match: unknown[]) => {
    const groups = match.at(-1) as { label: string };
    return groups.label;
  });
  const handles = mentionHandles(mentions, actors);
  return stripPreviewEmphasis(captions)
    .replace(mentionToken, (token, id: string) => resolveMention(token, id, handles))
    .replace(/\uFFFC(\d+)\uFFFC/g, (_, index: string) => literals[Number(index)] ?? "")
    .trim();
}

function stripPreviewEmphasis(line: string): string {
  return line.replace(previewEmphasis, (token, bold: string | undefined, italic: string | undefined) => {
    const content = bold ?? italic;
    return content === undefined ? token : stripPreviewEmphasis(content);
  });
}

function resolveMention(token: string, id: string, handles: ReadonlyMap<string, string>): string {
  const handle = handles.get(id);
  return handle === undefined ? token : `@${handle}`;
}

function httpsUrl(destination: string): string | undefined {
  if (!/^https:\/\//i.test(destination)) return;
  const url = URL.parse(destination);
  if (url?.protocol === "https:") return url.href;
}

function inline(text: string, handles: ReadonlyMap<string, string>): ReactNode[] {
  const nodes: ReactNode[] = [];
  let plain = "";
  let offset = 0;
  for (const { 0: token, index, groups } of text.matchAll(inlineTokens)) {
    plain += text.slice(offset, index);
    offset = index + token.length;
    const { code, actor, handle, image, label, url, bold, italic, strike } = groups ?? {};
    const href = url && image === "" ? httpsUrl(url) : undefined;
    const key = `inline-${index}`;
    let element: ReactNode;
    if (code !== undefined) element = createElement("code", { key }, code);
    else if (href && label !== undefined) {
      const caption = label.replace(mentionToken, (token, id: string) => resolveMention(token, id, handles));
      element = createElement("a", { key, href, target: "_blank", rel: "noopener noreferrer nofollow" }, caption);
    } else if (bold !== undefined) element = createElement("strong", { key }, inline(bold, handles));
    else if (italic !== undefined) element = createElement("em", { key }, inline(italic, handles));
    else if (strike !== undefined) element = createElement("del", { key }, inline(strike, handles));
    else if (handle || (actor && handles.has(actor))) {
      const caption = actor ? resolveMention(token, actor, handles) : token;
      element = createElement("span", { key, className: "message-mention" }, caption);
    } else {
      plain += token;
      continue;
    }
    if (plain) nodes.push(plain);
    plain = "";
    nodes.push(element);
  }
  plain += text.slice(offset);
  if (plain) nodes.push(plain);
  return nodes;
}

function fence(line: string) {
  return /^ {0,3}(`{3,})([^`]*)$/.exec(line);
}

function heading(line: string) {
  return /^ {0,3}(#{1,6})(?:[ \t]+(.*)|$)/.exec(line);
}

function listItem(line: string) {
  const [, leading = "", marker, start, space = "", text = ""] =
    /^( {0,3})([-*+]|(\d{1,9})[.)])([ \t]+|$)(.*)$/.exec(line) ?? [];
  if (!marker) return;
  const width = leading.length + marker.length;
  const padding = space.startsWith("\t") ? 4 - (width % 4) : space.length > 4 ? 1 : Math.max(1, space.length);
  return { marker: marker.slice(-1), start, indent: width + padding, text: space.slice(padding) + text };
}

function mentionHandles(mentions: readonly Mention[], fallback?: ActorHandles) {
  const handles = new Map<string, string>();
  fallback?.forEach((entry, id) => {
    const handle = typeof entry === "string" ? entry : entry.handle;
    if (handle) handles.set(id, handle);
  });
  for (const { actor } of mentions) if (actor) handles.set(actor.id, actor.handle);
  return handles;
}

const quote = /^ {0,3}>[ \t]?/;
const rule = /^ {0,3}(?:([-*_])(?:[ \t]*\1){2,})[ \t]*$/;

function interrupts(line: string): boolean {
  return Boolean(fence(line) || heading(line) || quote.test(line) || rule.test(line) || listItem(line));
}

function listFenceEnds(lines: readonly string[]) {
  // Index raw fence boundaries once, even when a list ends before its fence does.
  const ends = new Map<number, number>();
  const nextClose: number[] = [];
  for (let index = lines.length - 1; index >= 0; index--) {
    const [, marker, info] = fence(lines[index] ?? "") ?? [];
    if (!marker) continue;
    ends.set(index, nextClose[marker.length] ?? lines.length);
    if (!info?.trim()) {
      // A longer fence can close a shorter one. This loop is bounded by the
      // number of backticks on this line.
      for (let width = 3; width <= marker.length; width++) nextClose[width] = index;
    }
  }
  return ends;
}

function renderList(
  lines: readonly string[],
  key: number,
  first: NonNullable<ReturnType<typeof listItem>>,
  inlineText: (text: string) => ReactNode[],
  depth: number,
  findFenceEnd: (index: number) => number,
) {
  const items = [];
  let end = key;
  for (let item = first; item.marker === first.marker; ) {
    const start = end++;
    const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(item.text);
    const text = task ? item.text.slice(task[0].length) : item.text;
    const content = [text];
    const indent = " ".repeat(item.indent);
    let fenceWidth = fence(text)?.[1]?.length ?? 0;
    while (end < lines.length) {
      const line = (lines[end] ?? "").replace(/^ {0,3}\t/, "    ");
      if (line.trim() && !line.startsWith(indent)) break;
      const stripped = line.slice(item.indent);
      if (fenceWidth > 0) {
        if (isClosingFence(stripped, fenceWidth)) fenceWidth = 0;
      } else {
        fenceWidth = fence(stripped)?.[1]?.length ?? 0;
        // A raw opener with a closer outside the list belongs to the outer block.
        const close = fenceWidth > 0 && fence(line) ? lines[findFenceEnd(end)] : undefined;
        if (close && !close.startsWith(indent)) break;
      }
      content.push(stripped);
      end++;
    }
    const blocks = renderBlocks(content, inlineText, depth + 1, true);
    if (task) {
      blocks.unshift(
        createElement("input", {
          key: "task",
          type: "checkbox",
          disabled: true,
          checked: task[1] !== " ",
          "aria-label": "Task completion",
        }),
      );
    }
    items.push(createElement("li", { key: start, className: task ? "message-task" : undefined }, blocks));
    const next = rule.test(lines[end] ?? "") ? undefined : listItem(lines[end] ?? "");
    if (!next) break;
    item = next;
  }
  return {
    node: createElement(
      first.start === undefined ? "ul" : "ol",
      { key, start: first.start === undefined ? undefined : Number(first.start) },
      items,
    ),
    end,
  };
}

export function renderMarkdown(text: string, mentions: readonly Mention[] = [], actors?: ActorHandles): ReactNode[] {
  const handles = mentionHandles(mentions, actors);
  return renderBlocks(text.split(/\r\n?|\n/), (text) => inline(text, handles), 0);
}

function renderBlocks(
  lines: readonly string[],
  inlineText: (text: string) => ReactNode[],
  depth: number,
  tight = false,
): ReactNode[] {
  // Deeply nested user input must never exhaust the call stack.
  if (depth >= 32) return [createElement("p", { key: 0 }, lines.join("\n"))];
  const blocks = [];
  let fenceEnds: Map<number, number> | undefined;
  const findFenceEnd = (index: number) => {
    fenceEnds ??= listFenceEnds(lines);
    return fenceEnds.get(index) ?? lines.length;
  };
  for (let index = 0; index < lines.length; ) {
    const key = index;
    const line = lines[index++] ?? "";
    if (!line.trim()) continue;

    const marker = fence(line)?.[1];
    const [, hashes, title] = heading(line) ?? [];
    const list = listItem(line);
    const table = !interrupts(line) && tableHeader(line, lines[index] ?? "");
    if (marker) {
      index = codeFenceEnd(lines, index, marker.length);
      blocks.push(createElement("pre", { key }, createElement("code", null, lines.slice(key + 1, index).join("\n"))));
      index++;
    } else if (hashes) {
      const text = (title ?? "").replace(/(?:^|[ \t]+)#+[ \t]*$/, "").trim();
      blocks.push(createElement(`h${hashes.length}`, { key }, inlineText(text)));
    } else if (quote.test(line)) {
      while (quote.test(lines[index] ?? "")) index++;
      const content = lines.slice(key, index).map((line) => line.replace(quote, ""));
      const children = renderBlocks(content, inlineText, depth + 1);
      const tail = children.at(-1);
      if (content.at(-1)?.trim() && isValidElement<{ children: ReactNode }>(tail) && tail.type === "p") {
        const start = index;
        while (lines[index]?.trim() && !interrupts(lines[index] ?? "")) index++;
        if (index > start) {
          const continuation = inlineText(`\n${lines.slice(start, index).join("\n")}`);
          children.splice(-1, 1, createElement("p", { key: tail.key }, tail.props.children, continuation));
        }
      }
      blocks.push(createElement("blockquote", { key }, children));
    } else if (rule.test(line)) {
      blocks.push(createElement("hr", { key }));
    } else if (list) {
      const result = renderList(lines, key, list, inlineText, depth, findFenceEnd);
      blocks.push(result.node);
      index = result.end;
    } else if (table) {
      const result = renderTable(lines, key, table, inlineText, interrupts);
      blocks.push(result.node);
      index = result.end;
    } else {
      while ((lines[index] ?? "").trim() && !interrupts(lines[index] ?? "")) index++;
      const content = inlineText(lines.slice(key, index).join("\n"));
      if (tight && key === 0) blocks.push(...content);
      else blocks.push(createElement("p", { key }, content));
    }
  }
  return blocks;
}

function isClosingFence(line: string, width: number): boolean {
  const closing = fence(line);
  return (closing?.[1]?.length ?? 0) >= width && !closing?.[2]?.trim();
}

function codeFenceEnd(lines: readonly string[], start: number, width: number): number {
  let end = start;
  while (end < lines.length && !isClosingFence(lines[end] ?? "", width)) end++;
  return end;
}

/** Source ranges of code blocks recognized by the prose renderer. */
export function markdownCodeRanges(text: string) {
  const lines = text.split(/\r\n?|\n/);
  const offsets = [0, ...Array.from(text.matchAll(/\r\n?|\n/g), (match) => match.index + match[0].length)];
  const ranges: { start: number; end: number }[] = [];
  for (let index = 0; index < lines.length; index++) {
    const marker = fence(lines[index] ?? "")?.[1];
    if (!marker) continue;
    const end = codeFenceEnd(lines, index + 1, marker.length);
    ranges.push({ start: offsets[index] ?? 0, end: offsets[end + 1] ?? text.length });
    index = end;
  }
  return ranges;
}
