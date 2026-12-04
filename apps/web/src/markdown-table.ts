import { createElement, type ReactNode } from "react";

function cells(line: string) {
  const text = line.trim();
  const values: string[] = [];
  let value = "";
  let start = 0;
  let hasPipe = false;
  let trailingPipe = false;
  for (const match of text.matchAll(/(?<!\\)(\\+)?\|/g)) {
    const slashes = match[1] ?? "";
    value += text.slice(start, match.index);
    start = match.index + match[0].length;
    trailingPipe = slashes.length % 2 === 0;
    if (!trailingPipe) {
      value += `${slashes.slice(1)}|`;
      continue;
    }
    hasPipe = true;
    if (match.index > 0) values.push((value + slashes).trim());
    value = "";
  }
  if (!trailingPipe || start < text.length) values.push((value + text.slice(start)).trim());
  return { values, hasPipe };
}

export function tableHeader(line: string, delimiter: string) {
  if (!delimiter.includes("-") || !/^[:| \t-]+$/.test(delimiter)) return;
  const { values, hasPipe } = cells(line);
  const columns = cells(delimiter);
  if (!hasPipe && !columns.hasPipe) return;
  if (!values.length || values.length !== columns.values.length) return;
  if (!columns.values.every((value) => /^:?-+:?$/.test(value))) return;
  const alignments = columns.values.map((value) => {
    if (value.endsWith(":")) return value.startsWith(":") ? "center" : "right";
    return value.startsWith(":") ? "left" : undefined;
  });
  return { values, alignments };
}

export function renderTable(
  lines: readonly string[],
  key: number,
  header: NonNullable<ReturnType<typeof tableHeader>>,
  inline: (text: string) => ReactNode[],
  interrupts: (line: string) => boolean,
) {
  function row(values: string[], index: number, tag: "th" | "td") {
    const scope = tag === "th" ? "col" : undefined;
    const children = header.alignments.map((align, column) => {
      return createElement(tag, { key: column, scope, align }, inline(values[column] ?? ""));
    });
    return createElement("tr", { key: index }, children);
  }
  const rows = [];
  let end = key + 2;
  // Bound expansion by source length even across many separate tables.
  let budget = (lines[key]?.length ?? 0) + (lines[key + 1]?.length ?? 0);
  while (end < lines.length) {
    const line = lines[end];
    if (!line?.trim() || interrupts(line)) break;
    budget += 2 * line.length - header.values.length;
    if (budget < 0) break;
    const { values } = cells(line);
    rows.push(row(values, end++, "td"));
  }
  const head = createElement("thead", null, row(header.values, key, "th"));
  const body = rows.length ? createElement("tbody", null, rows) : null;
  const table = createElement("table", null, head, body);
  return { node: createElement("div", { key, className: "message-table" }, table), end };
}
