import type { Client } from "@the-vibe-company/openboard";
import { Field, Input, Select, Textarea } from "../ui/index.ts";

type Principal = Parameters<Client["createGrant"]>[0]["principals"][number];
type ExplainInput = Parameters<Client["explainGrants"]>[0];
export type Connections = Awaited<ReturnType<Client["listConnections"]>>["connections"];

const identities = [
  ["connection", "Connection"],
  ["user", "User"],
  ["github", "GitHub"],
  ["oidc", "OIDC"],
  ["project", "Project"],
  ["app", "App"],
] as const;
const groups = [
  ["everyone", "Everyone"],
  ["all-users", "All users"],
  ["all-connections", "All connections"],
  ["all-projects", "All projects"],
  ["all-apps", "All apps"],
] as const;

export function GrantPrincipalFields({
  kind,
  onKind,
  connections,
  explain,
  selfOnly,
}: {
  kind: string;
  onKind: (kind: string) => void;
  connections?: Connections;
  explain?: boolean;
  selfOnly?: boolean;
}) {
  const choices = explain
    ? [["self", "Current identity"], ...(selfOnly ? [] : identities)]
    : [...identities, ...groups];
  return (
    <>
      <Field label="Principal type">
        {(field) => (
          <Select {...field} value={kind} onChange={(event) => onKind(event.currentTarget.value)}>
            {choices.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <PrincipalInputs key={kind} kind={kind} connections={connections} explain={explain} />
    </>
  );
}

function PrincipalInput({ name, label, required }: { name: string; label: string; required?: boolean }) {
  return <Field label={label}>{(field) => <Input {...field} name={name} required={required} />}</Field>;
}

function PrincipalInputs({
  kind,
  connections,
  explain,
}: {
  kind: string;
  connections?: Connections;
  explain?: boolean;
}) {
  const environmentLabel = explain ? "Environment" : "Environments (comma-separated)";
  switch (kind) {
    case "connection":
      return explain ? (
        <PrincipalInput name="connection" label="Connection ID" required />
      ) : (
        <Field label="Connection">
          {(field) => (
            <Select {...field} name="connection" required>
              <option value="">Select a connection</option>
              {connections?.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Select>
          )}
        </Field>
      );
    case "user":
      return <PrincipalInput name="user" label="User ID" required />;
    case "github":
      return (
        <>
          <PrincipalInput name="repository" label="GitHub repository or ID" required />
          <PrincipalInput name="workflow" label="Workflow" />
          <PrincipalInput name="branch" label="Branch" />
          <PrincipalInput name="event" label="Event" />
        </>
      );
    case "oidc":
      return (
        <>
          <PrincipalInput name="issuer" label="OIDC issuer" required />
          <Field label="OIDC claims" hint="Enter one name=value per line, such as sub=release.">
            {(field) => <Textarea {...field} name="claims" rows={3} required={!explain} />}
          </Field>
        </>
      );
    case "project":
    case "all-projects":
      return (
        <>
          {kind === "project" && <PrincipalInput name="project" label="Project ID" required />}
          <PrincipalInput name="environment" label={environmentLabel} required={kind === "all-projects"} />
        </>
      );
    case "app":
      return <PrincipalInput name="app" label="App client ID" required />;
    default:
      return null;
  }
}

function fieldValue(fields: FormData, name: string): string {
  return String(fields.get(name) ?? "").trim();
}

function claimLines(fields: FormData) {
  return String(fields.get("claims") ?? "")
    .split(/\r?\n/)
    .filter((line) => line.trim());
}

function oidcClaims(fields: FormData) {
  const claims = new Map<string, string[]>();
  for (const line of claimLines(fields)) {
    const equals = line.indexOf("=");
    const name = line.slice(0, equals);
    const value = line.slice(equals + 1);
    if (equals < 1 || !name || !value) throw new Error("Enter every OIDC claim as name=value.");
    claims.set(name, [...(claims.get(name) ?? []), value]);
  }
  if (!claims.has("sub")) throw new Error("Add a sub claim for the OIDC principal.");
  return Object.fromEntries(claims);
}

function githubFilters(fields: FormData) {
  return {
    workflow: fieldValue(fields, "workflow") || undefined,
    branch: fieldValue(fields, "branch") || undefined,
    event: fieldValue(fields, "event") || undefined,
  };
}

export function grantPrincipal(kind: string, fields: FormData): Principal {
  const environments = fieldValue(fields, "environment")
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
  switch (kind) {
    case "connection":
      return { kind, connection: fieldValue(fields, "connection") };
    case "user":
      return { kind, userId: fieldValue(fields, "user").replace(/^ob:user:/, "") };
    case "github":
      return { kind, repository: fieldValue(fields, "repository"), ...githubFilters(fields) };
    case "oidc":
      return { kind, issuer: fieldValue(fields, "issuer"), claims: oidcClaims(fields) };
    case "project":
      return { kind, project: fieldValue(fields, "project"), environments };
    case "all-projects":
      if (!environments.length) throw new Error("Enter at least one environment.");
      return { kind, environments };
    case "app":
      return { kind, app: fieldValue(fields, "app") };
    case "all-apps":
    case "all-users":
    case "all-connections":
    case "everyone":
      return { kind };
    default:
      throw new Error("Select a principal type.");
  }
}

export function explainInput(kind: string, fields: FormData): ExplainInput {
  const channel = fieldValue(fields, "channel");
  switch (kind) {
    case "connection":
      return { channel, connection: fieldValue(fields, "connection") };
    case "user":
      return { channel, user: fieldValue(fields, "user").replace(/^ob:user:/, "") };
    case "github":
      return { channel, github: fieldValue(fields, "repository"), ...githubFilters(fields) };
    case "oidc":
      return { channel, oidc: fieldValue(fields, "issuer"), claim: claimLines(fields) };
    case "project":
      return {
        channel,
        project: fieldValue(fields, "project"),
        environment: fieldValue(fields, "environment") || undefined,
      };
    case "app":
      return { channel, app: fieldValue(fields, "app") };
    default:
      return { channel };
  }
}
