import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useId, useState } from "react";
import { schemaQuery } from "../api/schemas.ts";
import { BlockJsonTree } from "./BlockJsonTree.tsx";
import { losslessJson } from "./json-value.ts";
import "./BlockView.css";

export function BlockFields({ data, schema }: { data: Record<string, unknown>; schema?: Record<string, unknown> }) {
  return <BlockJsonTree data={data} schema={schema} />;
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
  const [copyStatus, setCopyStatus] = useState("");
  const copyJson = () =>
    void Promise.resolve()
      .then(() => navigator.clipboard.writeText(losslessJson(data, source)))
      .then(
        () => setCopyStatus("JSON copied."),
        () => setCopyStatus("Could not copy JSON."),
      );

  return (
    <section className="message-block" aria-labelledby={title}>
      <div className="block-header">
        <h3 id={title}>
          <Link to="/$org/$board/settings/schemas" params={board} search={{ schema: id }}>
            {id}
          </Link>
        </h3>
        <div className="block-actions">
          <span role="status" className="block-muted">
            {copyStatus}
          </span>
          <button type="button" className="block-btn" onClick={copyJson}>
            Copy JSON
          </button>
        </div>
      </div>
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
