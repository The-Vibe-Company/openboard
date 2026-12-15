import type { GrantPrincipal, GrantPrincipalInput } from "@openboard/contract";
import { Misuse } from "./commands/index.ts";

/** Reads a principal flag and any modifiers immediately following it. */
export function readGrantPrincipal(args: readonly string[], start: number, end: number, removing = false) {
  let next = start + 1;
  function take(flag: string) {
    const value = args[next];
    if (next >= end || !value || value.startsWith("--")) throw new Misuse(`${flag} takes a value`);
    next++;
    return value;
  }
  function environments() {
    const values: string[] = [];
    while (next < end && ["--environment", "-e"].includes(args[next] ?? "")) {
      if (removing) throw new Misuse("remove the project principal and re-add it with the environments to keep");
      const flag = args[next++] ?? "";
      values.push(...take(flag).split(","));
    }
    return values.length ? values : ["production"];
  }
  const flag = args[start] ?? "";
  let principal: GrantPrincipalInput;
  switch (flag) {
    case "--user":
      principal = { kind: "user", userId: take(flag) };
      break;
    case "--app":
      principal = { kind: "app", app: take(flag) };
      break;
    case "--connection":
      principal = { kind: "connection", connection: take(flag) };
      break;
    case "--project":
    case "-p":
      principal = { kind: "project", project: take(flag), environments: environments() };
      break;
    case "--all-projects":
      principal = { kind: "all-projects", environments: environments() };
      break;
    case "--all-users":
      principal = { kind: "all-users" };
      break;
    case "--all-apps":
      principal = { kind: "all-apps" };
      break;
    case "--everyone":
      principal = { kind: "everyone" };
      break;
    case "--all-connections":
      principal = { kind: "all-connections" };
      break;
    case "--github": {
      const repository = take(flag);
      const fields: Record<string, string> = {};
      while (next < end) {
        const arg = args[next];
        if (arg !== "--workflow" && arg !== "--git-branch" && arg !== "--event") break;
        next++;
        fields[arg === "--git-branch" ? "branch" : arg.slice(2)] = take(arg);
      }
      principal = { kind: "github", repository, ...fields };
      break;
    }
    case "--oidc": {
      const issuer = take(flag);
      const modifier = () => {
        const arg = args[next];
        if (next >= end || (arg !== "--audience" && arg !== "--claim")) return undefined;
        next++;
        return arg;
      };
      principal = { kind: "oidc", issuer, ...oidcModifiers(modifier, take) };
      break;
    }
    case "--audience":
      throw new Misuse("--audience follows --oidc <issuer>");
    default:
      throw new Misuse(`unknown option ${flag}`);
  }
  return { principal, next };
}

/** Reads the `--audience` and `--claim` modifiers that follow `--oidc <issuer>`. */
function oidcModifiers(modifier: () => "--audience" | "--claim" | undefined, take: (flag: string) => string) {
  let audience: string | undefined;
  const claims = readClaims(() => {
    for (let flag = modifier(); flag !== undefined; flag = modifier()) {
      if (flag === "--claim") return take(flag);
      if (audience !== undefined) throw new Misuse("an --oidc principal takes one --audience");
      audience = take(flag);
    }
    return undefined;
  });
  return { claims, ...(audience !== undefined && { audience }) };
}

function readClaims(nextClaim: () => string | undefined): Record<string, string | string[]> {
  const claims = new Map<string, string[]>();
  for (let claim = nextClaim(); claim !== undefined; claim = nextClaim()) {
    const separator = claim.indexOf("=");
    if (separator <= 0 || separator === claim.length - 1) throw new Misuse("--claim takes name=value");
    const name = claim.slice(0, separator);
    const values = claims.get(name) ?? [];
    values.push(claim.slice(separator + 1));
    claims.set(name, values);
  }
  return Object.fromEntries(
    Array.from(claims, ([name, [first, ...rest]]) => [
      name,
      first !== undefined && rest.length === 0 ? first : [first ?? "", ...rest],
    ]),
  );
}

export function describeGrantPrincipal(principal: GrantPrincipalInput | GrantPrincipal): string {
  switch (principal.kind) {
    case "user":
      return `--user ${principal.userId}`;
    case "connection":
      return `--connection ${principal.connection}`;
    case "app":
      return `--app ${"app" in principal ? principal.app : principal.clientId}`;
    case "project":
      return `--project ${"project" in principal ? principal.project : principal.projectId}${describeEnvironments(principal.environments)}`;
    case "all-projects":
      return `--all-projects${describeEnvironments(principal.environments)}`;
    case "github":
      return [
        "--github",
        ("repositoryId" in principal ? principal.repositoryId : null) ?? principal.repository,
        ...(principal.workflow ? ["--workflow", principal.workflow] : []),
        ...(principal.branch ? ["--git-branch", principal.branch] : []),
        ...(principal.event ? ["--event", principal.event] : []),
      ].join(" ");
    case "oidc":
      return [
        "--oidc",
        principal.issuer,
        ...(principal.audience !== undefined ? ["--audience", principal.audience] : []),
        ...Object.entries(principal.claims).flatMap(([name, values]) =>
          [values].flat().map((value) => `--claim ${name}=${value}`),
        ),
      ].join(" ");
    default:
      return `--${principal.kind}`;
  }
}

function describeEnvironments(environments: string[]): string {
  return environments.length ? ` --environment ${environments.join(",")}` : "";
}
