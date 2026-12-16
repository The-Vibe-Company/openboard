import { type CSSProperties, useEffect, useRef, useState } from "react";
import { BlockStringValue } from "./BlockStringValue.tsx";
import { schemaObject } from "./BlockViewSchema.tsx";
import * as jv from "./json-value.ts";

type Collection = Record<string, unknown> | unknown[];
type Schema = Record<string, unknown> | undefined;
type Row = { key: string; label: string; value: unknown; schema?: Schema; description?: string };

const isExpandable = (v: unknown): v is Collection =>
  Array.isArray(v) ? v.length > 0 : Object.keys(schemaObject(v) ?? {}).length > 0;

function ValueCopyButton({ label, value }: { label: string; value: unknown }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onCopied = () => {
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1500);
  };
  const copy = () =>
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(jv.copyValueText(value)))
      .then(onCopied, () => setCopied(false));
  const aria = `${copied ? "Copied" : "Copy"} ${label}`;
  return (
    <button type="button" className="block-btn block-val-copy" aria-label={aria} onClick={copy}>
      {copied ? "✓" : "Copy"}
    </button>
  );
}

function CollapsibleToken({ value, label }: { value: string; label: string }) {
  const [open, setOpen] = useState(false);
  const { prefix, suffix } = jv.tokenParts(value);
  const toggle = () => setOpen((v) => !v);
  const aria = `${open ? "Collapse" : "Expand"} ${label}`;
  return (
    <span className="block-leaf">
      <span className="block-val block-mono block-token" data-expanded={open}>
        <span className="block-token-prefix">{prefix}</span>
        <span className="block-token-suffix">{suffix}</span>
      </span>
      <span className="block-actions">
        <button type="button" className="block-btn" aria-expanded={open} aria-label={aria} onClick={toggle}>
          {open ? "↙" : "↗"}
        </button>
        <ValueCopyButton label={label} value={value} />
      </span>
    </span>
  );
}

export function PrimitiveValue({ value, schema, label }: { value: unknown; schema?: Schema; label: string }) {
  if (typeof value === "string" && jv.isFramedString(value))
    return <BlockStringValue value={value} label={label} copy={<ValueCopyButton label={label} value={value} />} />;
  const href = typeof value === "string" ? jv.safeHref(value, schema) : undefined;
  if (typeof value === "string" && !href && jv.isCollapsibleToken(value))
    return <CollapsibleToken value={value} label={label} />;
  const empty = value === undefined || (typeof value === "object" && value !== null);
  const kind = value === null ? "null block-muted" : typeof value;
  const text = empty ? (Array.isArray(value) ? "[]" : value === undefined ? "undefined" : "{}") : String(value);
  const node = href ? (
    <a className="block-val block-val-link" href={href} target="_blank" rel="noopener noreferrer">
      {value as string}
    </a>
  ) : typeof value === "string" ? (
    <span className="block-val block-val-string">{jv.formatString(value)}</span>
  ) : (
    <span className={`block-val block-mono ${empty ? "block-muted" : `block-val-${kind}`}`}>{text}</span>
  );
  return (
    <span className="block-leaf">
      {node}
      {!empty && <ValueCopyButton label={label} value={value} />}
    </span>
  );
}

function TreeRow({ row, hasGutter, depth }: { row: Row; hasGutter: boolean; depth: number }) {
  const nested = isExpandable(row.value) ? row.value : undefined;
  const [open, setOpen] = useState(depth < 2);
  const toggle = () => setOpen((v) => !v);
  const aria = `${open ? "Collapse" : "Expand"} ${row.label}`;
  const count = nested && (Array.isArray(nested) ? `[${nested.length}]` : `{${Object.keys(nested).length}}`);
  return (
    <div className="block-row">
      {hasGutter &&
        (nested ? (
          <button type="button" className="block-chevron" aria-expanded={open} aria-label={aria} onClick={toggle}>
            {open ? "▾" : "▸"}
          </button>
        ) : (
          <span />
        ))}
      <span className="block-key block-mono block-muted">{row.label}</span>
      <div className="block-cell">
        {nested ? (
          <span className="block-leaf">
            <span className="block-mono block-muted">{open ? count : jv.previewCollection(nested)}</span>
            <ValueCopyButton label={row.label} value={nested} />
          </span>
        ) : (
          <PrimitiveValue value={row.value} schema={row.schema} label={row.label} />
        )}
        {row.description && <small className="block-field-description">{row.description}</small>}
      </div>
      {nested && open && <BlockJsonTree data={nested} schema={row.schema} depth={depth + 1} />}
    </div>
  );
}

export function BlockJsonTree({ data, schema, depth = 0 }: { data: Collection; schema?: Schema; depth?: number }) {
  const props = schemaObject(schema?.properties) ?? {};
  const fallback = schemaObject(schema?.additionalProperties);
  const rows: Row[] = Array.isArray(data)
    ? data.map((value, i) => ({
        key: String(i),
        label: String(i),
        value,
        schema: schemaObject(Array.isArray(schema?.items) ? schema.items[i] : schema?.items),
      }))
    : jv.orderedKeys(data, schema).map((name) => {
        const prop = Object.hasOwn(props, name) ? schemaObject(props[name]) : undefined;
        const label = typeof prop?.title === "string" && prop.title ? prop.title : name;
        const description = typeof prop?.description === "string" && prop.description ? prop.description : undefined;
        return { key: name, label, value: data[name], schema: prop ?? fallback, description };
      });
  const hasGutter = rows.some((r) => isExpandable(r.value));
  const maxKey = Math.min(22, rows.reduce((m, r) => Math.max(m, Array.from(r.label).length), 4) + 2);
  const style = { "--block-key-w": `${maxKey}ch` } as CSSProperties;
  return (
    <div className="block-tree" data-depth={depth} data-has-gutter={hasGutter} style={style}>
      {rows.length ? (
        rows.map((row) => <TreeRow key={row.key} row={row} hasGutter={hasGutter} depth={depth} />)
      ) : (
        <span className="block-val block-mono block-muted">{Array.isArray(data) ? "[]" : "{}"}</span>
      )}
    </div>
  );
}
