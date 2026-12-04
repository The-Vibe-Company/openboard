import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId } from "react";
import { schemaQuery } from "../api/schemas.ts";
import { schemaObject } from "./BlockViewSchema.tsx";
import "./BlockView.css";

function fieldValue(value: unknown, schema: unknown): ReactNode {
  const definition = schemaObject(schema);
  const data = schemaObject(value);
  if (data) return <BlockFields data={data} schema={definition} />;
  if (Array.isArray(value)) {
    const items = definition?.items;
    return (
      <ul>
        {value.map((item, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: JSON arrays have positional items and no IDs.
          <li key={index}>{fieldValue(item, Array.isArray(items) ? items[index] : items)}</li>
        ))}
      </ul>
    );
  }
  if (typeof value === "string" && /^https?:\/\//i.test(value)) {
    const url = URL.parse(value);
    if (url && (url.protocol === "https:" || (url.protocol === "http:" && definition?.format === "uri")))
      return (
        <a href={url.href} target="_blank" rel="noopener noreferrer">
          {value}
        </a>
      );
  }
  return String(value);
}

export function BlockFields({
  data,
  schema,
}: {
  data: Record<string, unknown>;
  schema?: Record<string, unknown> | undefined;
}) {
  const properties = schemaObject(schema?.properties) ?? {};
  const names = [
    ...Object.keys(properties).filter((name) => Object.hasOwn(data, name)),
    ...Object.keys(data).filter((name) => !Object.hasOwn(properties, name)),
  ];
  return (
    <dl>
      {names.map((name) => {
        const property = Object.hasOwn(properties, name) ? properties[name] : undefined;
        const { title, description } = schemaObject(property) ?? {};
        return (
          <div key={name}>
            <dt>{typeof title === "string" && title ? title : name}</dt>
            <dd>
              {fieldValue(data[name], property ?? schema?.additionalProperties)}
              {typeof description === "string" && description && (
                <small className="block-field-description">{description}</small>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

export function BlockView({
  id,
  data,
  source,
  board,
}: {
  id: string;
  data: Record<string, unknown>;
  source: string;
  board: { org: string; board: string };
}) {
  const title = useId();
  const { data: schema } = useQuery(schemaQuery(board, id));
  return (
    <section className="message-block" aria-labelledby={title}>
      <h3 id={title}>
        <Link to="/$org/$board/settings/schemas" params={board} search={{ schema: id }}>
          {id}
        </Link>
      </h3>
      <BlockFields data={data} schema={schema} />
      <details>
        <summary>Raw JSON</summary>
        <pre>
          <code>{source}</code>
        </pre>
      </details>
    </section>
  );
}
