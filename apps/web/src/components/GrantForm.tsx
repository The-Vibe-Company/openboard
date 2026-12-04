import { BoardError, type Client } from "@the-vibe-company/openboard";
import { useState } from "react";
import { type Can, formatCan, grantError, parseCan } from "../api/grants.ts";
import { Button, Card, Field, Textarea } from "../ui/index.ts";
import { type Connections, GrantPrincipalFields, grantPrincipal } from "./GrantFormPrincipal.tsx";
import "./GrantForm.css";

export function GrantError({ error }: { error: unknown }) {
  return <span role="alert">{grantError(error).join("\n")}</span>;
}

const accessPresets = [
  ["Full board", "*=all"],
  ["Read & post", "*=read,post"],
  ["Agent worker", "*=read,post,react,label"],
  ["Channel scoped", "dev/=read,post"],
  ["Read-only", "*=read"],
] as const;

export function AccessPresets({ value, onSelect }: { value: string; onSelect: (value: string) => void }) {
  return (
    <fieldset className="access-presets">
      <legend>Permission presets</legend>
      {accessPresets.map(([label, rule]) => (
        <Button
          key={rule}
          size="small"
          variant="secondary"
          aria-pressed={value === rule}
          onClick={() => onSelect(rule)}
        >
          {label}
        </Button>
      ))}
    </fieldset>
  );
}

type FormProps = {
  onCancel: () => void;
} & (
  | { initial: Can; onSave: (can: Can) => Promise<void> }
  | {
      connections: Connections;
      onSave: (can: Can, principal: Parameters<Client["createGrant"]>[0]["principals"][number]) => Promise<void>;
    }
);

export function GrantForm(props: FormProps) {
  const [text, setText] = useState(() => ("initial" in props ? formatCan(props.initial) : ""));
  const [kind, setKind] = useState("connection");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ value: unknown; permissions: boolean }>();
  function updatePermissions(value: string) {
    setText(value);
    if (error?.permissions) setError(undefined);
  }

  return (
    <form
      aria-label={"initial" in props ? "Edit grant permissions" : "Add grant"}
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        const fields = new FormData(event.currentTarget);
        setPending(true);
        setError(undefined);
        let parsed = false;
        try {
          const can = parseCan(text);
          parsed = true;
          if ("connections" in props) await props.onSave(can, grantPrincipal(kind, fields));
          else await props.onSave(can);
        } catch (error) {
          const permissions =
            !parsed ||
            (error instanceof BoardError && (error.reason === "invalid_channel" || error.code === "grant_empty"));
          setError({ value: error, permissions });
        } finally {
          setPending(false);
        }
      }}
    >
      <Card className="grant-form">
        <fieldset disabled={pending}>
          {"connections" in props && (
            <GrantPrincipalFields kind={kind} onKind={setKind} connections={props.connections} />
          )}
          <AccessPresets value={text} onSelect={updatePermissions} />
          <Field
            label="Permissions"
            hint="Enter one pattern=permissions per line, for example deploys/=read,post."
            error={error?.permissions && <GrantError error={error.value} />}
          >
            {(field) => (
              <Textarea
                {...field}
                required
                rows={4}
                value={text}
                onChange={(event) => updatePermissions(event.target.value)}
              />
            )}
          </Field>
          <div>
            <Button type="submit" pending={pending}>
              {"initial" in props ? "Save changes" : "Create grant"}
            </Button>
            <Button variant="secondary" onClick={props.onCancel}>
              Cancel
            </Button>
          </div>
          {error && !error.permissions && <GrantError error={error.value} />}
        </fieldset>
      </Card>
    </form>
  );
}
