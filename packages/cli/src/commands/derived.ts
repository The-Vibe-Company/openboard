import { type CliSpec, claimNextTask, operations } from "@openboard/contract";
import { leaseSeconds } from "../duration.ts";
import { printDerivedResult, taskMentions } from "../format-mentions.ts";
import { type RegisteredCommand as Command, type CommandContext, Misuse } from "./index.ts";
import { guardNumericChannel } from "./input/channel.ts";
import { readTaskNote, writeText } from "./input/write.ts";
import { isQualified, profileActor, taskAssignCommand } from "./tasks/assign.ts";
import { guardExistingThreadTaskCreate } from "./tasks/hints.ts";
import { taskNeedsCommand } from "./tasks/needs.ts";

type Contracted = (typeof operations)[number];
type Invoke = (input: Readonly<Record<string, unknown>>) => Promise<unknown>;
type Field = { readonly type?: unknown; readonly "x-ref"?: unknown };
type Part = { readonly properties: Readonly<Record<string, Field>>; readonly required?: readonly string[] };

/** Every input field of an operation, with whether a request must carry it. */
function fieldsOf(operation: Contracted): Map<string, { schema: Field; required: boolean }> {
  const parts = Object.values(operation.input) as Part[];
  return new Map(
    parts.flatMap((part) =>
      Object.entries(part.properties).map(([name, schema]) => [
        name,
        { schema, required: part.required?.includes(name) ?? false },
      ]),
    ),
  );
}

/** An option's text as its field takes it: a plain decimal for an integer field, the text otherwise. */
function optionValue(field: Field, text: string): unknown {
  if (field.type === "number" && /^(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/.test(text)) return Number(text);
  return field.type === "integer" && /^(?:0|[1-9]\d{0,15})$/.test(text) ? Number(text) : text;
}

/** Adds `k=v`, a value of a repeatable map option such as `--label` or of a trailing map argument, to `name`'s map. */
function addEntry(input: Record<string, unknown>, name: string, what: string, text: string, allowEmpty = false) {
  const split = text.indexOf("=");
  if (split < 1 || (!allowEmpty && split === text.length - 1)) throw new Misuse(`${what} takes k=v, a key and a value`);
  // No prototype, so `__proto__=x` stays a key the board refuses instead of vanishing here.
  putEntry(input, name, text.slice(0, split), text.slice(split + 1));
}

function putEntry(input: Record<string, unknown>, name: string, key: string, value: string | null) {
  input[name] ??= Object.create(null);
  const entries = input[name] as Record<string, string | null>;
  // A key holds one value: a later `--label k=…` replaces an earlier one, as upstream's CLI does.
  if (Object.hasOwn(entries, key) && (entries[key] === null) !== (value === null)) {
    throw new Misuse(`conflicting conditions for label ${key}`);
  }
  entries[key] = value;
}

/** Positionals fill `args` in order, so every one up to the last required argument must be given. */
function requiredPositionals(args: readonly string[], fields: ReturnType<typeof fieldsOf>): number {
  return args.findLastIndex((name) => fields.get(name)?.required) + 1;
}

/** A last argument naming a map field, such as `set` in `ob label <id> k=v...`, takes every remaining positional. */
function takesEntries(args: readonly string[], fields: ReturnType<typeof fieldsOf>): boolean {
  return fields.get(args.at(-1) ?? "")?.schema.type === "object";
}

/** Positional arguments in order, or as many as `alternative` names filling it, with options only before `--`. */
function inputOf(
  ctx: CommandContext,
  args: readonly string[],
  fields: ReturnType<typeof fieldsOf>,
  flags: ReadonlyMap<string, string>,
  nullEntries: ReadonlyMap<string, string>,
  alternative?: readonly string[],
) {
  const input: Record<string, unknown> = {};
  const positional: string[] = [];
  for (let at = 0; at < ctx.args.length; at++) {
    const word = ctx.args[at] ?? "";
    if (at >= ctx.optionsEnd || !word.startsWith("--")) {
      positional.push(word);
      continue;
    }
    const flag = word.slice(2);
    const name = flags.get(flag);
    if (name === undefined) throw new Misuse(`unknown option ${word}`);
    const field = fields.get(name)?.schema ?? {};
    if (field.type === "boolean") {
      input[name] = true;
      continue;
    }
    const value = ctx.args[at + 1];
    if (
      value === undefined ||
      at + 1 >= ctx.optionsEnd ||
      (value.startsWith("--") &&
        (fields.get(flags.get(value.slice(2)) ?? "")?.schema.type === "boolean" ||
          name === "file" ||
          name === "schema"))
    ) {
      throw new Misuse(`${word} takes a value`);
    }
    if (nullEntries.has(flag)) putEntry(input, name, value, null);
    else if (field.type === "object") addEntry(input, name, word, value, [...nullEntries.values()].includes(name));
    else if (field.type === "array") input[name] = [...((input[name] as string[] | undefined) ?? []), value];
    else if (name === "lease" && field.type === "integer") input[name] = leaseSeconds(value);
    else input[name] = optionValue(field, value);
    at += 1;
  }
  if (alternative !== undefined) {
    const forms = [args, alternative].map((form) => form.map((name) => `<${name}>`).join(" ")).join(", or ");
    if (positional.length === alternative.length) {
      alternative.forEach((name, at) => {
        const value = positional[at] ?? "";
        // A message ID is decimal: anything else is the other form missing an argument.
        if (fields.get(name)?.schema["x-ref"] === "message" && !/^\d+$/.test(value)) {
          throw new Misuse(`expected ${forms}`);
        }
        input[name] = value;
      });
      return input;
    }
    if (positional.length !== args.length) throw new Misuse(`expected ${forms}`);
  }
  const needed = requiredPositionals(args, fields);
  const entries = takesEntries(args, fields);
  if (positional.length < needed || (!entries && positional.length > args.length)) {
    throw new Misuse("wrong number of arguments. Quote text containing spaces");
  }
  positional.forEach((value, at) => {
    const name = args[Math.min(at, args.length - 1)] ?? "";
    if (entries && at >= args.length - 1) addEntry(input, name, "each label", value);
    else input[name] = value;
  });
  return input;
}

function commandUsage(
  command: readonly string[],
  args: readonly string[],
  fields: ReturnType<typeof fieldsOf>,
  options: string[],
  alternative?: readonly string[],
) {
  const needed = requiredPositionals(args, fields);
  const shown = args.map((arg, at) => {
    const label = command[0] === "tasks" && (arg === "result" || arg === "reason") ? `${arg}|-` : arg;
    return at < needed ? `<${label}>` : `[${label}]`;
  });
  if (takesEntries(args, fields)) shown[shown.length - 1] = needed === args.length ? "<k=v>..." : "[k=v]...";
  // Two forms each take all their arguments: `(<channel> <text> | <re>)`.
  const forms = [args, alternative ?? []].map((form) => form.map((arg) => `<${arg}>`).join(" "));
  if (alternative !== undefined) shown.splice(0, shown.length, `(${forms.join(" | ")})`);
  return `ob ${[...command, ...shown, ...options].join(" ")}`;
}

function deriveFlags(operation: Contracted & { cli: CliSpec }, fields: ReturnType<typeof fieldsOf>) {
  const { args, alternative, options: renamed = {}, nullEntryOptions = {} } = operation.cli;
  const policy = operation.name === "getConnectionPolicy";
  const complete = operation.name === "completeTask";
  const nullEntries = new Map(Object.entries(nullEntryOptions));
  const flags = new Map<string, string>(complete ? [["claim", "claim"]] : []);
  const options: string[] = complete ? ["[--claim]"] : [];
  for (const [name, { schema }] of fields) {
    if (args.includes(name) || alternative?.includes(name) || operation.cli.implicit?.includes(name)) continue;
    const flag = renamed[name] ?? name;
    if (schema.type === "boolean" && renamed[name] !== undefined) {
      flags.set(flag, name);
      options.push(`[--${flag}]`);
    } else if (operation.name === "listChannels" && name === "archived") {
      flags.set(flag, name);
      options.push("[--archived <exclude|include|only>]");
    } else if (schema.type === "string" || schema.type === "integer" || schema.type === "number") {
      flags.set(flag, name);
      const option = `--${flag} <${flag}>`;
      options.push(policy ? option : `[${option}]`);
    } else if (schema.type === "object") {
      flags.set(flag, name);
      options.push(`[--${flag} <k=v>]...`);
    } else if (schema.type === "array") {
      // A repeatable option, such as `--unset k` on `ob label`: each one adds a value.
      flags.set(flag, name);
      options.push(`[--${flag} <${flag}>]...`);
    }
  }
  for (const [flag, name] of nullEntries) {
    flags.set(flag, name);
    options.push(`[--${flag} <key>]...`);
  }
  return { flags, options, nullEntries };
}

/** `ob <command…> <args…> [--option value]`, one per operation with a `cli` block. */
function derive(operation: Contracted & { cli: CliSpec }): Command {
  const { command, args, alternative } = operation.cli;
  const fields = fieldsOf(operation);
  if (operation.name === "claimNextTask") fields.set("label", { schema: { type: "array" }, required: false });
  if (operation.name === "createTask") fields.set("for", { schema: { type: "string" }, required: false });
  // A field's flag is its own name unless the contract gives it upstream's: `--idempotency-key` for `id`.
  const complete = operation.name === "completeTask";
  if (complete) fields.set("claim", { schema: { type: "boolean" }, required: false });
  const { flags, options, nullEntries } = deriveFlags(operation, fields);
  const post = operation.name === "postMessage";
  const createTask = operation.name === "createTask";
  const write = post || createTask || operation.name === "editMessage";
  const requiredText = fields.get("text")?.required;
  if (write) {
    for (const name of ["file", "schema"]) flags.set(name, name);
    if (requiredText) fields.set("text", { schema: { type: "string" }, required: false });
    options.push("[--schema <name@v>]");
    if (!post && !createTask) options.push("[--file <path|->]");
  }
  if (createTask) {
    fields.set("single", { schema: { type: "boolean" }, required: false });
    flags.set("single", "single");
  }
  let usage =
    operation.name === "claimNextTask"
      ? "ob tasks claim (--ready <channel> | [--next] --channel <channel>) [--lease <lease>] [--label <label>]... [--from <principal>]... [--wait <duration>]"
      : commandUsage(command, args, fields, options, alternative);
  if (acceptsConnectionName(operation.name)) usage = usage.replace("<id>", "<name|id>");
  if (operation.name === "claimNextTask") {
    fields.set("next", { schema: { type: "boolean" }, required: false });
    flags.set("next", "next");
    flags.set("ready", "channel");
  }
  return {
    words: command,
    ...(operation.name === "listWebhookDeliveries" && { help: operation.summary }),
    ...(post && { help: "Use --attach with a local file of at most 4 MB. Repeat for up to ten files." }),
    usage: post
      ? `ob post <channel> <text> ${options.filter((option) => !option.startsWith("[--re ")).join(" ")}\nob post <channel> --file <path|->\nob post --re <id> (<text>|- | --file <path|->)\nob post <channel> --attach <file>`
      : createTask
        ? `${usage}\nob tasks create <channel> --file <path|-> [--idempotency-key <id>] [--no-sync]\nob tasks create <channel> --file <path|-> (--single | --schema <name@v>)`
        : usage,
    async run(ctx) {
      const file = write && hasOption("--file", ctx, flags, fields);
      const positionals = post && hasOption("--re", ctx, flags, fields) ? ["text"] : args;
      const parsed = inputOf(ctx, positionals, fields, flags, nullEntries, file ? undefined : alternative);
      if (createTask && !file) guardExistingThreadTaskCreate(parsed);
      if (
        (post || createTask) &&
        parsed.re === undefined &&
        typeof parsed.channel === "string" &&
        /^#?\d+$/.test(parsed.channel)
      ) {
        await guardNumericChannel(ctx.client, parsed.channel);
      }
      if (createTask && file && parsed.single !== true && parsed.schema === undefined) {
        const { runTaskBatch } = await import("./tasks/batch.ts");
        return runTaskBatch(ctx, parsed);
      }
      const input = write ? resolveWrite(ctx, parsed, requiredText) : parsed;
      if (post) {
        if ((typeof input.channel === "string") === (typeof input.re === "string"))
          throw new Misuse("expected a channel or --re with one message ID");
        if (input.attachments === undefined && input.text === undefined)
          throw new Misuse("expected a channel and the message's text");
      }
      if (Array.isArray(input.attachments)) {
        const { uploadFiles } = await import("./attachments/attach.ts");
        input.attachments = await uploadFiles(ctx, input.attachments);
      }
      return runDerived(ctx, operation.name, input);
    },
  };
}

function resolveWrite(ctx: CommandContext, input: Record<string, unknown>, required?: boolean) {
  const { file, schema, single, text, ...rest } = input;
  if (single && !file) throw new Misuse("--single requires --file");
  const body = writeText(
    text as string | undefined,
    file as string | undefined,
    schema as string | undefined,
    ctx.readStdin,
  );
  if (required && body === undefined) throw new Misuse("supply text or --file");
  return body === undefined ? rest : { ...rest, text: body };
}

const acceptsConnectionName = (name: Contracted["name"]) => name === "getConnection" || name === "revokeConnection";

async function runDerived(ctx: CommandContext, name: Contracted["name"], input: Record<string, unknown>) {
  if (name === "listBoards") input.org = (await import("./org/organization.ts")).organization(ctx);
  if (name === "reactToMessage") input.emoji = (await import("./input/emoji.ts")).normalizeEmoji(String(input.emoji));
  if (name.endsWith("Task")) {
    if (typeof input.reason === "string") input.reason = readTaskNote(input.reason, "reason", ctx.readStdin);
    if (typeof input.result === "string") input.result = readTaskNote(input.result, "result", ctx.readStdin);
  }
  if (name === "getConnectionPolicy") {
    if (ctx.profile === undefined || input.can === undefined) throw new Misuse("policy requires --as and --can");
    input.profile = ctx.profile;
  }
  if (name === "blockTask") {
    const { runBlockTask } = await import("./tasks/hold.ts");
    return runBlockTask(ctx, input as { id: string; reason: string; kind?: string });
  }
  if (name === "cancelSchedule") {
    const { runCancelSchedule } = await import("./schedule/index.ts");
    return runCancelSchedule(ctx, String(input.id));
  }
  if (name === "cancelTask") {
    const { runCancelTask } = await import("./tasks/cancel.ts");
    return runCancelTask(ctx, input as { id: string; reason: string });
  }
  if (name === "renewTask") {
    const { runRenewTask } = await import("./tasks/renew.ts");
    return runRenewTask(ctx, input as { id: string; lease?: number });
  }
  if (name === "completeTask") {
    const { runCompleteTask } = await import("./tasks/complete.ts");
    return runCompleteTask(ctx, input as Parameters<typeof runCompleteTask>[1]);
  }
  if (name === "failTask" || name === "releaseTask") {
    const { runSettleTask } = await import("./tasks/complete.ts");
    const { id, reason } = input as { id: string; reason: string };
    return runSettleTask(ctx, id, name === "failTask" ? "failed" : "released", (proof) =>
      name === "failTask" ? ctx.client.failTask({ id, reason, ...proof }) : ctx.client.releaseTask({ id, ...proof }),
    );
  }
  if (name === "createTask" && typeof input.for === "string" && !isQualified(input.for)) {
    input.for = profileActor((await ctx.client.getMe({})).principal, input.for);
  }
  if (name === "claimNextTask") return (await import("./tasks/claim.ts")).runClaimNext(ctx, input);
  if (name === "claimTask") {
    const { runClaimTask } = await import("./tasks/claim.ts");
    return runClaimTask(ctx, input as Parameters<typeof runClaimTask>[1]);
  }
  if (name === "createTask") {
    const { runTaskCommand } = await import("./tasks/claim.ts");
    const invoke = () => ctx.client.createTask(input as Parameters<typeof ctx.client.createTask>[0]);
    return runTaskCommand(ctx, input.claim === true, () =>
      input.re === undefined ? taskMentions(ctx, invoke()) : invoke(),
    );
  }
  if (acceptsConnectionName(name)) {
    const { resolveConnectionId } = await import("./connections.ts");
    input.id = await resolveConnectionId(ctx, String(input.id));
  }
  const answer =
    name === "getTaskBatch"
      ? await (await import("./tasks/batch.ts")).readBatch(ctx, String(input.id))
      : await (ctx.client[name] as Invoke)(input);
  printDerivedResult(ctx, name, answer, input);
  return 0;
}

function hasOption(
  option: string,
  ctx: CommandContext,
  flags: ReadonlyMap<string, string>,
  fields: ReturnType<typeof fieldsOf>,
) {
  for (let index = 0; index < ctx.optionsEnd; index++) {
    const word = ctx.args[index];
    if (word === option) return true;
    if (!word?.startsWith("--")) continue;
    const name = flags.get(word.slice(2));
    if (name && fields.get(name)?.schema.type !== "boolean") index++;
  }
  return false;
}

export const derivedCommands: readonly Command[] = operations.flatMap((operation) => {
  if (operation.cli === false || operation.name === "createTaskBatch" || operation.name === "claimNextTask") return [];
  if (operation.name === "claimTask") {
    const byId = derive({ ...operation, cli: operation.cli });
    const next = derive({ ...claimNextTask, cli: claimNextTask.cli || operation.cli });
    const fields = fieldsOf(claimNextTask);
    const flags = new Map([
      ["label", "label"],
      ["from", "from"],
      ["wait", "wait"],
      ["lease", "lease"],
      ["channel", "channel"],
      ["ready", "channel"],
    ]);
    return [
      {
        ...byId,
        usage: `${byId.usage}\n${next.usage}`,
        run: (ctx) =>
          ["--channel", "--ready", "--next"].some((option) => hasOption(option, ctx, flags, fields))
            ? next.run(ctx)
            : byId.run(ctx),
      },
    ];
  }
  if (operation.name === "assignTask") return [taskAssignCommand(operation.cli.command)];
  if (operation.name === "setTaskNeeds") return [taskNeedsCommand(operation.cli.command)];
  return [derive({ ...operation, cli: operation.cli })];
});
