import process from "node:process";
import type {
  archiveChannel,
  createChannel,
  deleteChannel,
  getConnection,
  getWebhook,
  listBoards,
  listChannels,
  listConnections,
  listInboundReceived,
  listSchemas,
  listTasks,
  listWebhookDeliveries,
  ManagedConnection,
  OutputOf,
  reopenTask,
  retryWebhookDelivery,
  revokeGrant,
  testWebhook,
  unarchiveChannel,
  unblockTask,
  Webhook,
} from "@openboard/contract";
import { BoardError } from "@openboard/contract";
import { grantsText } from "./grant-views.ts";
import { writeLine } from "./stream-output.ts";

/** Where the CLI writes; tests hand in their own. */
export interface Output {
  out(line: string): void;
  write?(line: string, signal: AbortSignal): Promise<boolean>;
  err(line: string): void;
}

export const consoleOutput: Output = Object.freeze({
  out: (line: string) => console.log(line),
  err: (line: string) => console.error(line),
  write: (line: string, signal: AbortSignal) => writeLine(process.stdout, line, signal),
});

/** Keep ordinary line breaks and tabs in bodies while making terminal controls visible. */
export function terminalText(text: string): string {
  return text
    .replaceAll("\r\n", "\n")
    .replace(/[\p{Cc}\p{Bidi_Control}\p{Zl}\p{Zp}]/gu, (char) =>
      char === "\n" || char === "\t" ? char : escapedControl(char),
    );
}

export function terminalLine(text: string): string {
  return terminalText(text).replace(/[\n\t]/g, escapedControl);
}

function escapedControl(char: string): string {
  return `\\u{${char.codePointAt(0)?.toString(16)}}`;
}

export function webhookText(webhook: Webhook): string {
  const state = webhook.enabled ? "enabled" : ["disabled", webhook.disabledReason].filter(Boolean).join(": ");
  const line = `${webhook.id}  ${webhook.name}  ${webhook.url}  ${state}`;
  return line.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (character) => `\\u{${(character.codePointAt(0) ?? 0).toString(16)}}`,
  );
}

function shellArg(arg: string): string {
  return /^[\w./-]+$/.test(arg) ? arg : `'${arg.replaceAll("'", "'\"'\"'")}'`;
}

/** The codes whose `next` the CLI prints: the board's way out of a bad input, or of a reply someone answered first. */
const GUIDED = new Set([
  "invalid_request",
  "newer_message",
  "grant_lockout",
  "too_large",
  "task_claimed",
  "channel_archived",
  "channel_not_empty",
  "channel_has_dependents",
]);

export const setupHint =
  "Set BOARD_URL to a board URL, or run ob login <origin> or ob connect <board-url> --as <name>.";
export const credentialHint = "Run ob login <origin> or ob connect <board-url> --as <name>.";

const networkChecks = "Check DNS, TLS certificates and network access";
export const networkHint = `${networkChecks} for the board.`;

class UnreachableReceiver extends BoardError {
  constructor() {
    super("unreachable", "the receiver could not be reached");
  }
}

/** A board error followed by the board's recovery guidance when supplied. */
export function printError(output: Output, error: BoardError, options: { json: boolean; boardCommand?: string }): void {
  if (options.json) {
    const { status, reason = error.code, message, next, hint } = error;
    output.err(JSON.stringify({ status, reason, message, next, hint }));
    return;
  }
  const next = GUIDED.has(error.code) || error.code === "claim_lost" ? error.next : undefined;
  output.err(`error: ${error.code}: ${terminalText(error.message)}`);
  if (error.reason) output.err(`reason: ${error.reason}`);
  if (error.hint) output.err(terminalText(error.hint));
  for (const step of next ?? []) {
    if (step.kind === "run" && step.argv.every((arg) => !/[\p{Cc}\p{Cf}]/u.test(arg))) {
      output.err(`next: ${step.argv.map(shellArg).join(" ")}`);
    }
  }
  if (error.code === "unreachable") {
    const hint = error instanceof UnreachableReceiver ? `${networkChecks} for the webhook receiver.` : networkHint;
    output.err(`Next step: ${hint} Run ob doctor to check your board connection.`);
  }
  if (!options.boardCommand) return;
  if (error.code === "claim_lost" && !error.hint && !next?.length) {
    const next =
      options.boardCommand === "tasks block"
        ? "If you own the task, retry ob tasks block without the stale claim."
        : "Run ob tasks claim <id> before retrying.";
    output.err(`Next step: ${next}`);
  }
  if (error.code === "unauthorized") output.err(`Next step: ${credentialHint}`);
}

type Written = {
  readonly id: string;
  readonly text: string;
  readonly schedule?: { readonly id: string };
  readonly author?: { readonly name: string; readonly via?: { readonly name: string } } | null;
};

/** Who wrote a message as upstream shows it: `fixer-2 via laptop`, or the author's name alone. */
export function authorText(author: NonNullable<Written["author"]>): string {
  return author.via ? `${author.name} via ${author.via.name}` : author.name;
}

/** First line of a message, with an ellipsis when more lines follow. */
export function messagePreview(text: string): string {
  const [first = "", ...rest] = text.trim().split(/\r?\n/);
  return `${first.trimEnd()}${rest.length > 0 ? " …" : ""}`;
}

/** A message on one line: its ID, who wrote it when the board says, then the first line of its text. */
export function messageLine(message: Written): string {
  const by = message.author ? `${authorText(message.author)}: ` : "";
  const scheduled = message.schedule ? ` · scheduled ${message.schedule.id}` : "";
  return `#${message.id}  ${by}${messagePreview(message.text)}${scheduled}`;
}

/** A word as a shell reads it back: quoted unless it is plain. */
export const shellWord = (word: string) =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

type ChannelsInput = {
  readonly prefix?: string;
  readonly limit?: number;
  readonly archived?: string;
};

/** One line per channel with its counts, then the command for the next page when there is one. */
function channelsText(output: unknown, input: Readonly<Record<string, unknown>>): string {
  const { channels, next } = output as OutputOf<typeof listChannels>;
  const lines = channels.map(({ path, messages, threads, archivedAt }) => {
    const title = archivedAt === undefined ? path : `${path} [archived]`;
    if (messages === undefined || threads === undefined) return title;
    return `${title}  ${threads} ${threads === 1 ? "thread" : "threads"} · ${messages} ${messages === 1 ? "message" : "messages"}`;
  });
  if (next === null) return lines.join("\n");
  const { prefix, limit, archived } = input as ChannelsInput;
  const options = [
    ...(archived === undefined ? [] : ["--archived", archived]),
    ...(limit === undefined ? [] : ["--limit", String(limit)]),
    "--after",
    next,
  ];
  const argv =
    prefix === undefined
      ? ["ob", "channels", ...options]
      : prefix.startsWith("-") || ["create", "archive", "unarchive", "delete"].includes(prefix)
        ? ["ob", "channels", ...options, "--", prefix]
        : ["ob", "channels", prefix, ...options];
  return [...lines, "", `(more not shown: ${argv.map(shellWord).join(" ")})`].join("\n");
}

type TasksInput = {
  readonly channel?: string;
  readonly state?: string;
  readonly label?: readonly string[];
  readonly by?: string;
  readonly owner?: string;
  readonly for?: string;
  readonly needs?: string;
  readonly latest?: boolean;
  readonly limit?: number;
};

type ListedTask = OutputOf<typeof listTasks>["tasks"][number];

function taskState(task: ListedTask["message"]["task"], now: number): string {
  if (task?.state !== "claimed" || !task.claim) return task?.state ?? "";
  const actor = task.claim.actor.replace(
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
    (character) => `\\u{${character.codePointAt(0)?.toString(16)}}`,
  );
  const remaining = Date.parse(task.claim.until) - now;
  if (!Number.isFinite(remaining)) return `claimed (${actor})`;
  if (remaining <= 0) return `claimed (${actor}, lease expired)`;
  const minutes = Math.floor(remaining / 60_000);
  return `claimed (${actor}, ${minutes || "<1"}m left)`;
}

/** A task on one line: its ID, state, the first line of its text, then its root's labels but the state's. */
function taskLine({ message }: ListedTask, now: number): string {
  const [first = "", ...rest] = message.text.trim().split(/\r?\n/);
  const labels = Object.entries(message.labels ?? {})
    .filter(([key]) => key !== "board.task")
    .map(([key, value]) => `${key}=${value}`);
  const text = `${first.trimEnd()}${rest.length > 0 ? " …" : ""}`;
  return [`#${message.id}`, taskState(message.task, now), text, ...(labels.length > 0 ? [labels.join(" ")] : [])].join(
    "  ",
  );
}

/** One line per task, oldest first, then on a full page the command that reads the next one (upstream `vb tasks`). */
function tasksText(output: unknown, input: Readonly<Record<string, unknown>>, now: () => number): string {
  const { tasks, cursor } = output as OutputOf<typeof listTasks>;
  const { channel, state, label = [], by, owner, for: assignee, needs, latest, limit } = input as TasksInput;
  if (tasks.length === 0) {
    const which = state === undefined || state === "open" ? "open " : state === "all" ? "" : `${state} `;
    return `no ${which}tasks${channel === undefined ? "" : ` in ${channel}`}`;
  }
  const listedAt = now();
  const lines = tasks.map((task) => taskLine(task, listedAt));
  if (latest || tasks.length < (limit ?? 50)) return lines.join("\n");
  const named = (flag: string, value: string | undefined) => (value === undefined ? [] : [flag, value]);
  const options = [
    ...named("--state", state),
    ...label.flatMap((value) => ["--label", value]),
    ...named("--by", by),
    ...named("--owner", owner),
    ...named("--for", assignee),
    ...named("--needs", needs),
    ...named("--limit", limit === undefined ? undefined : String(limit)),
    "--after",
    cursor,
  ];
  const argv =
    channel === undefined
      ? ["ob", "tasks", ...options]
      : channel.startsWith("-") || channel === "create"
        ? ["ob", "tasks", ...options, "--", channel]
        : ["ob", "tasks", channel, ...options];
  return [...lines, `(more not shown: ${argv.map(shellWord).join(" ")})`].join("\n");
}

/** A connection on one line, then one indented line per live agent; the hint is never enough to use its secret. */
function connectionText(connection: ManagedConnection): string {
  const { name, id, secretHint, lastUsedAt, agents } = connection;
  const head = `${name}  ${id}  secret ${secretHint}  last used ${lastUsedAt ?? "never"}`;
  const agentLines = agents.map((agent) => `  agent ${agent.id}  ${agent.profile}  expires ${agent.expiresAt}`);
  return [head, ...(agentLines.length > 0 ? agentLines : ["  no agents"])].join("\n");
}

type FormatInput = Readonly<Record<string, unknown>>;

/** How a derived command prints its operation's answer and input without `--json`; raw JSON for one not listed. */
export const formats: Readonly<Record<string, (output: unknown, input: FormatInput, now: () => number) => string>> =
  Object.freeze({
    createChannel: (output) => {
      const { channel, created } = output as OutputOf<typeof createChannel>;
      return created ? `created ${channel.path}` : `${channel.path} already exists`;
    },
    archiveChannel: (output) => {
      const { channel, archived } = output as OutputOf<typeof archiveChannel>;
      return archived ? `${channel.path} archived` : `${channel.path} is already archived`;
    },
    deleteChannel: (output) => {
      const { path, messages, tasks, schedules } = output as OutputOf<typeof deleteChannel>;
      const contents = [
        `${messages} message${messages === 1 ? "" : "s"}`,
        `${tasks} task${tasks === 1 ? "" : "s"}`,
        `${schedules} pending schedule${schedules === 1 ? "" : "s"}`,
      ];
      return `deleted ${path} (${contents.join(", ")})`;
    },
    unarchiveChannel: (output) => {
      const { channel, unarchived } = output as OutputOf<typeof unarchiveChannel>;
      return unarchived ? `${channel.path} unarchived` : `${channel.path} is already active`;
    },
    getConnection: (output) => connectionText((output as OutputOf<typeof getConnection>).connection),
    listBoards: (output) =>
      (output as OutputOf<typeof listBoards>).boards
        .map(({ slug, name }) => terminalLine(`${slug}  ${name}`))
        .join("\n") || "no boards",
    listChannels: channelsText,
    listGrants: grantsText,
    listConnections: (output) => {
      const { connections } = output as OutputOf<typeof listConnections>;
      return connections.length === 0 ? "no connections" : connections.map(connectionText).join("\n");
    },
    listInboundReceived: (output) =>
      (output as OutputOf<typeof listInboundReceived>).events
        .map(({ eventId, status, matched, results }) => {
          // The sender supplies this ID. Keep terminal controls and line breaks out of the text view.
          const id = eventId.replace(
            /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu,
            (char) => `\\u{${char.codePointAt(0)?.toString(16)}}`,
          );
          const actions = results.flatMap((result) =>
            Object.entries(result).map(([action, target]) => `${action} ${target}`),
          );
          return [id, status, `matched ${matched.length ? matched.join(",") : "none"}`, ...actions].join("  ");
        })
        .join("\n"),
    listSchemas: (output) =>
      (output as OutputOf<typeof listSchemas>).schemas
        .map(({ id, builtIn, by, at, description }) =>
          [id, builtIn ? "built in" : at, by, description].filter(Boolean).join("  "),
        )
        .join("\n"),
    listTasks: tasksText,
    unblockTask: (output) => {
      const { task, outcome } = output as OutputOf<typeof unblockTask>;
      if (outcome === "unblocked") return `unblocked ${task.id}`;
      return outcome === "unchanged" ? "unchanged" : task.id;
    },
    reopenTask: (output) => {
      const { task, outcome } = output as OutputOf<typeof reopenTask>;
      return outcome === "reopened" ? `reopened ${task.id}` : "unchanged";
    },
    getWebhook: (output) => webhookText(output as OutputOf<typeof getWebhook>),
    listWebhookDeliveries: (output) =>
      (output as OutputOf<typeof listWebhookDeliveries>).deliveries
        .map(({ id, state, attempt, lastStatus, lastError }) =>
          [id, state, `attempt ${attempt}`, lastStatus, lastError === "status" ? null : lastError]
            .filter((part) => part !== null)
            .join("  "),
        )
        .join("\n"),
    retryWebhookDelivery: (output) => `queued ${(output as OutputOf<typeof retryWebhookDelivery>).id}`,
    testWebhook: (output) => {
      const { delivery } = output as OutputOf<typeof testWebhook>;
      if (delivery.status === null) throw new UnreachableReceiver();
      if (!delivery.ok) throw new BoardError("remote_error", `the receiver answered ${delivery.status}`);
      return `delivered ${delivery.id} ${delivery.status} in ${delivery.ms} ms`;
    },
    revokeGrant: (output, { id }) =>
      (output as OutputOf<typeof revokeGrant>).revoked ? `revoked ${String(id)}` : `${String(id)} is already gone`,
    postMessage: (output: unknown) => (output as { message: { id: string } }).message.id,
  });
