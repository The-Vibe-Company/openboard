import { useState } from "react";
import { Button, Table } from "../ui/index.ts";

export function schemaObject(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function SchemaFields({ schema }: { schema: Record<string, unknown> }) {
  const properties = Object.entries(schemaObject(schema.properties) ?? {});
  const required = Array.isArray(schema.required) ? schema.required : [];
  if (!properties.length) return <p>No declared fields.</p>;
  return (
    <div className="settings-table">
      <Table aria-label="Schema fields">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Type</th>
            <th scope="col">Required</th>
            <th scope="col">Description</th>
          </tr>
        </thead>
        <tbody>
          {properties.map(([name, property]) => {
            const definition = schemaObject(property);
            const type = [definition?.type]
              .flat()
              .filter((value) => typeof value === "string")
              .join(" / ");
            return (
              <tr key={name}>
                <th scope="row">
                  <code>{name}</code>
                </th>
                <td>{type || "—"}</td>
                <td>{required.includes(name) ? "Yes" : "No"}</td>
                <td>{typeof definition?.description === "string" ? definition.description : "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </div>
  );
}

export function SchemaDefinition({ id, schema }: { id: string; schema: Record<string, unknown> }) {
  const [copyStatus, setCopyStatus] = useState("");
  const json = JSON.stringify(schema, null, 2);
  async function copy() {
    try {
      await navigator.clipboard.writeText(json);
      setCopyStatus("JSON copied.");
    } catch {
      setCopyStatus("Could not copy JSON.");
    }
  }

  return (
    <>
      <p>Use this fence in a message to attach a structured block.</p>
      <pre className="settings-json">{`\`\`\`json#${id}\n{ ... }\n\`\`\``}</pre>
      <SchemaFields schema={schema} />
      <Button variant="secondary" size="small" onClick={() => void copy()}>
        Copy JSON
      </Button>
      <span role="status">{copyStatus}</span>
      <pre className="settings-json">{json}</pre>
    </>
  );
}
