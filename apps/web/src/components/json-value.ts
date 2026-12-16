import { schemaObject } from "./BlockViewSchema.tsx";

const DISALLOWED = /[\s\p{Cc}]/u;
const CONTROL_CHAR = /\p{Cc}/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DIGEST = /^([a-z][a-z0-9+.-]{1,15}:)([0-9a-f]{12,})$/i;
const JSON_NUM = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
const MD_BLOCK_LINE = /^ {0,3}(?:#{1,6} |(?:[-*+]|\d{1,9}\.) |`{3,6}(?:[^`]|$)|> )/;
const MD_MIN = 12;
const MD_MAX = 100_000;
const MD_PREFIX = 2048;
const MD_CLAMP_LINES = 6;
const MD_CLAMP_CHARS = 320;

export const isCollapsibleToken = (v: string): boolean => Array.from(v).length > 32 && !DISALLOWED.test(v);

export function tokenParts(value: string): { prefix: string; suffix: string } {
  const chars = Array.from(value);
  const cut = chars.length - (chars.length <= 2 ? 0 : Math.min(8, Math.floor(chars.length / 3)));
  return { prefix: chars.slice(0, cut).join(""), suffix: chars.slice(cut).join("") };
}

export function shortToken(value: string): string {
  if (UUID.test(value)) return `${value.slice(0, 8)}…`;
  const m = DIGEST.exec(value);
  if (m) return `${m[1]}${m[2]?.slice(0, 7)}…`;
  return /^[0-9a-f]{12,}$/i.test(value) && /[a-f]/i.test(value) ? `${value.slice(0, 7)}…` : value;
}

export const formatString = (v: string): string =>
  v === "" || v === "true" || v === "false" || v === "null" || JSON_NUM.test(v) ? JSON.stringify(v) : v;

export function safeHref(value: string, schema?: Record<string, unknown>): string | undefined {
  if (!/^https?:\/\//i.test(value)) return undefined;
  const u = URL.parse(value);
  return u && (u.protocol === "https:" || (u.protocol === "http:" && schema?.format === "uri")) ? u.href : undefined;
}

function clip(s: string, max: number): string {
  const c = Array.from(s);
  return c.length <= max ? s : `${c.slice(0, Math.max(1, max - 1)).join("")}…`;
}

function previewScalar(v: unknown): string {
  if (v === null) return "null";
  if (typeof v === "string") return clip(formatString(shortToken(v)), 24);
  if (Array.isArray(v)) return v.length ? `[${v.length}]` : "[]";
  const o = schemaObject(v);
  return o ? (Object.keys(o).length ? `{${Object.keys(o).length}}` : "{}") : String(v);
}

export function previewCollection(value: Record<string, unknown> | unknown[], maxChars = 64): string {
  const [open, close] = Array.isArray(value) ? ["[", "]"] : ["{", "}"];
  const parts = Array.isArray(value)
    ? value.map(previewScalar)
    : Object.entries(value).map(([k, v]) => `${k}: ${previewScalar(v)}`);
  if (!parts.length) return `${open}${close}`;
  const budget = Math.max(4, maxChars - 2);
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? "";
    const next = (i ? ", " : "") + part;
    if (out.length + next.length + (i < parts.length - 1 ? 3 : 0) <= budget) out += next;
    else return `${open}${out ? `${out}, …` : clip(part, Math.max(1, budget))}${close}`;
  }
  return `${open}${out}${close}`;
}

export const losslessJson = (data: unknown, source?: string): string =>
  typeof source === "string" && source.trim() ? source : (JSON.stringify(data, null, 2) ?? "null");

export const copyValueText = (v: unknown): string =>
  typeof v === "string" ? v : (JSON.stringify(v, null, 2) ?? String(v));

export function orderedKeys(data: Record<string, unknown>, schema?: Record<string, unknown>): string[] {
  const p = schemaObject(schema?.properties) ?? {};
  return [
    ...Object.keys(p).filter((k) => Object.hasOwn(data, k)),
    ...Object.keys(data).filter((k) => !Object.hasOwn(p, k)),
  ];
}

function hasBalancedPair(line: string, delim: string): boolean {
  const n = delim.length;
  let i = line.indexOf(delim);
  while (i !== -1) {
    if (line[i + n] === delim[0]) {
      while (line[i] === delim[0]) i++;
      i = line.indexOf(delim, i);
      continue;
    }
    const end = line.indexOf(delim, i + n);
    if (end === -1) return false;
    if (end > i + n && line.slice(i + n, end).trim().length > 0) return true;
    i = line.indexOf(delim, end + n);
  }
  return false;
}

function hasMarkdownLink(line: string): boolean {
  let mid = line.indexOf("](");
  while (mid !== -1) {
    const scheme = line.slice(mid + 2, mid + 10).toLowerCase();
    if (scheme.startsWith("https://") || scheme.startsWith("http://")) {
      const end = line.indexOf(")", mid + 2);
      if (end === -1) return false;
      const open = line.lastIndexOf("[", mid - 1);
      if (
        open !== -1 &&
        open < mid - 1 &&
        line[open - 1] !== "!" &&
        !line.slice(open + 1, mid).includes("]") &&
        /^https?:\/\/\S+$/i.test(line.slice(mid + 2, end))
      ) {
        return true;
      }
    }
    mid = line.indexOf("](", mid + 2);
  }
  return false;
}

export function looksLikeMarkdown(value: string): boolean {
  if (value.length < MD_MIN || value.length > MD_MAX) return false;
  const sample = value.slice(0, MD_PREFIX);
  if (!sample.includes("\n")) return false;
  for (const raw of sample.split("\n")) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (
      MD_BLOCK_LINE.test(line) ||
      hasBalancedPair(line, "**") ||
      hasBalancedPair(line, "`") ||
      hasMarkdownLink(line)
    ) {
      return true;
    }
  }
  return false;
}

export const escapeStringDisplay = (value: string): string => JSON.stringify(value);

export const isFramedString = (value: string): boolean =>
  value.includes("\n") || CONTROL_CHAR.test(value) || looksLikeMarkdown(value);

export function isLongMarkdown(value: string): boolean {
  if (value.length > MD_CLAMP_CHARS) return true;
  let lines = 1;
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "\n" && ++lines > MD_CLAMP_LINES) return true;
  }
  return false;
}
