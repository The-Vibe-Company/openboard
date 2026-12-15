import { randomUUID } from "node:crypto";
import process from "node:process";
import { setTimeout } from "node:timers/promises";
import { BoardError, type NextStep } from "@openboard/contract";
import type { Client, ClientOptions } from "@the-vibe-company/openboard";
import { derivedCommands } from "./commands/derived.ts";
import { type CommandContext, Misuse, type StandaloneContext } from "./commands/index.ts";
import { handwrittenCommands } from "./commands/reference/registry.ts";
import { formatStepArg, GuidedMisuse, taskThreadVerbHint } from "./commands/tasks/hints.ts";
import { completion, shells } from "./commands/utility/completion.ts";
import { showHelp, utilityCommands } from "./commands/utility/help.ts";
import { closest } from "./commands/utility/suggest.ts";
import { clientConfig } from "./config.ts";
import { consoleOutput, type Output, printError, setupHint, terminalText } from "./output.ts";
import { version } from "./version.ts";

export { clientEnvironment } from "./config.ts";

export interface CliOptions {
  readonly output?: Output;
  readonly fetch?: (request: Request) => Promise<Response>;
  readonly wait?: CommandContext["wait"];
  readonly now?: () => number;
  readonly timeoutSignal?: (ms: number) => AbortSignal;
  readonly readStdin?: () => string;
  readonly randomId?: () => string;
  /** Aborted on Ctrl-C; by default, the process's next SIGINT. */
  readonly interrupt?: AbortSignal;
}

const commands = [...handwrittenCommands, ...derivedCommands];
type AnyCommand = (typeof commands)[number];

function find(words: readonly string[]): AnyCommand | undefined {
  // A schedule with timing flags may target the channel named "cancel".
  if (
    words[0] === "schedule" &&
    words[1] === "cancel" &&
    words.slice(2).some((word) => word === "--in" || word === "--at" || word === "--every")
  ) {
    return handwrittenCommands.find((command) => command.words.join(" ") === "schedule");
  }
  return commands
    .filter((command) => command.words.every((word, at) => words[at] === word))
    .sort((a, b) => b.words.length - a.words.length)[0];
}

function usage(output: Output, json: boolean, problem: string, next?: string, steps?: readonly NextStep[]): number {
  if (json) {
    output.err(
      JSON.stringify({
        status: 400,
        reason: "invalid_request",
        message: problem,
        ...(steps?.length && { next: steps }),
        ...(next !== undefined && { hint: next }),
      }),
    );
    return 2;
  }
  output.err(`error: invalid_request: ${terminalText(problem)}`);
  if (next) output.err(`Next step: ${next}`);
  for (const step of steps ?? []) {
    if (step.kind === "run" && step.argv.every((arg) => !/[\p{Cc}\p{Cf}]/u.test(arg))) {
      output.err(`next: ${step.argv.map(formatStepArg).join(" ")}`);
    }
  }
  if (!steps?.length) output.err("Use ob help to list commands.");
  return 2;
}

function processInterrupt(name: "SIGINT" | "SIGTERM", injected?: AbortSignal) {
  if (name === "SIGINT" && injected) return { signal: injected, release: () => {} };
  const controller = new AbortController();
  const abort = () => controller.abort(name);
  process.on(name, abort);
  return { signal: controller.signal, release: () => process.off(name, abort) };
}

function takeGlobal(flags: string[], flag: string): string | undefined {
  const at = flags.indexOf(flag);
  if (at < 0) return;
  const value = flags[at + 1];
  if (!value || value.startsWith("--") || flags.indexOf(flag, at + 1) >= 0) {
    throw new Misuse(flag === "--as" ? "--as takes one profile name: --as fixer-2" : "--url takes one board URL");
  }
  flags.splice(at, 2);
  return value;
}

function overrideBoard(env: StandaloneContext["env"], address: string | undefined): StandaloneContext["env"] {
  if (address === undefined) return env;
  const url = URL.parse(address);
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password || /[?#]/.test(url.href)) {
    throw new Misuse("--url takes an HTTP(S) board URL without credentials, a query or a fragment");
  }
  if (env.BOARD_URL && URL.parse(env.BOARD_URL)?.origin !== url.origin) env = { ...env, BOARD_TOKEN: undefined };
  return { ...env, BOARD_URL: url.href.replace(/\/+$/, "") };
}

function unknownCommand(words: readonly string[], group?: string) {
  const typed = group ? words.slice(0, 2).join(" ") : (words[0] ?? "");
  const names = [...commands, ...utilityCommands].map(({ words }) =>
    group ? words.slice(0, 2).join(" ") : (words[0] ?? ""),
  );
  const match = closest(typed, group ? names.filter((name) => name.startsWith(`${group} `)) : names);
  return `unknown command: ${typed}${match ? `. Did you mean ob ${match}?` : ""}`;
}

/** `ob`'s client commands. Exit codes: 0 success, 1 error, 2 misuse, 130 interrupted (docs/codebase.md 5.3). */
export async function runCli(
  argv: readonly string[],
  env: Readonly<Record<string, string | undefined>>,
  options: CliOptions = {},
): Promise<number> {
  const output = options.output ?? consoleOutput;
  const end = argv.indexOf("--");
  const flags = end < 0 ? argv : argv.slice(0, end);
  const json = flags.includes("--json");
  const commandWords = flags.filter((arg) => arg !== "--json");
  let profileOverride: string | undefined;
  const url = commandWords.includes("--url");
  try {
    profileOverride = takeGlobal(commandWords, "--as");
    env = overrideBoard(env, takeGlobal(commandWords, "--url"));
  } catch (error) {
    if (!(error instanceof Misuse)) throw error;
    return usage(output, json, error.message);
  }
  const words = [...commandWords, ...(end < 0 ? [] : argv.slice(end + 1))];
  if (end < 0 && words.length === 1 && (words[0] === "--version" || words[0] === "-V")) {
    output.out(`ob ${version}`);
    return 0;
  }
  const helpFlag = end < 0 && (words.at(-1) === "--help" || words.at(-1) === "-h");
  const utility = utilityCommands.find(({ words: [name] }) => commandWords[0] === name);
  const command = utility ?? find(commandWords);
  if (words.length === 0 || (helpFlag && words.length === 1)) return showHelp(output, []);
  if (helpFlag && command && words.length === command.words.length + 1) {
    return showHelp(output, words.slice(0, -1));
  }
  if (helpFlag && words[0] === "help") return help(output, json, words.slice(1, -1));
  const taskHint = taskThreadVerbHint(commandWords, words);
  if (taskHint) return usage(output, json, taskHint.message, undefined, taskHint.next);
  if (!command) {
    const group = commands.find(({ words: name }) => name.length > 1 && name[0] === commandWords[0]);
    return usage(output, json, unknownCommand(commandWords, group?.words[0]));
  }
  try {
    const optionsEnd = Math.max(0, commandWords.length - command.words.length);
    const args = words.slice(command.words.length);
    const context = { args, optionsEnd, json, output, profile: profileOverride };
    if (!("run" in command)) return await runUtility(command.words[0], { ...context, env, options });
    if ("standalone" in command) return await command.run({ ...context, env, options });
    return await runBoardCommand(command, context, env, options, url);
  } catch (error) {
    return commandError(output, json, command, error);
  }
}

async function runBoardCommand(
  command: Extract<AnyCommand, { run(ctx: CommandContext): Promise<number> }>,
  context: Pick<CommandContext, "args" | "optionsEnd" | "json" | "output" | "profile">,
  env: StandaloneContext["env"],
  options: CliOptions,
  url: boolean,
): Promise<number> {
  const { output, json, profile: profileOverride } = context;
  const config = clientConfig(env);
  const profile = profileOverride ?? config.profile;
  if (!config.boardUrl) {
    return usage(
      output,
      json,
      "BOARD_URL is not set: point it at a board, as `ob serve` prints it",
      json ? undefined : setupHint,
    );
  }
  if (!/^https?:$/.test(URL.parse(config.boardUrl)?.protocol ?? "")) {
    return usage(output, json, "BOARD_URL is not an http(s) URL");
  }
  const connection: ClientOptions = { url: config.boardUrl, token: config.token, profile, fetch: options.fetch };
  const code = await command.run({
    ...context,
    ...lazyBoard(connection),
    env,
    interrupt: (name = "SIGINT") => processInterrupt(name, options.interrupt),
    boardUrl: config.boardUrl,
    ...(url && { urlOverride: config.boardUrl }),
    home: env.HOME,
    readStdin: options.readStdin,
    now: options.now ?? Date.now,
    wait: options.wait ?? ((ms, signal) => setTimeout(ms, undefined, { signal })),
    timeoutSignal: options.timeoutSignal ?? AbortSignal.timeout,
    randomId: options.randomId ?? randomUUID,
  });
  // A blocked stdout write can keep the process alive after the SIGINT handler finishes.
  if (json && code === 130 && !options.interrupt && !options.output && process.stdout.writableLength)
    process.exit(code);
  return code;
}

async function commandError(
  output: Output,
  json: boolean,
  command: AnyCommand | (typeof utilityCommands)[number],
  error: unknown,
) {
  if (error instanceof GuidedMisuse) return usage(output, json, error.message, undefined, error.next);
  if (error instanceof Misuse) return usage(output, json, `${error.message}: ${command.usage}`);
  if (error instanceof DOMException && error.name === "TimeoutError") {
    error = new BoardError("unreachable", "the board did not answer before the request timed out");
  }
  if (!(error instanceof BoardError) && !(error instanceof (await import("@the-vibe-company/openboard")).BoardError)) {
    throw error;
  }
  printError(output, error, {
    json,
    boardCommand: !("standalone" in command) && "run" in command ? command.words.join(" ") : undefined,
  });
  return 1;
}

function help(output: Output, json: boolean, words: readonly string[]): number {
  if (
    words.length &&
    ![...commands, ...utilityCommands].some(({ words: name }) => name.join(" ") === words.join(" "))
  ) {
    return usage(output, json, unknownCommand(words, words.length > 1 ? words[0] : undefined));
  }
  return showHelp(output, words);
}

async function runUtility(name: (typeof utilityCommands)[number]["words"][0], ctx: StandaloneContext): Promise<number> {
  if (name === "help") return help(ctx.output, ctx.json, ctx.args);
  if (name === "doctor") return (await import("./commands/utility/doctor.ts")).doctor(ctx);
  const shell = shells.find((value) => ctx.args[0] === value);
  if (!shell || ctx.args.length !== 1) throw new Misuse("choose bash, zsh or fish");
  ctx.output.out(completion(shell, [...commands, ...utilityCommands]));
  return 0;
}

/** The command can validate arguments before opening the SDK or creating its client. */
function lazyBoard(connection: ClientOptions): Pick<CommandContext, "client" | "tail"> {
  let client: Promise<Client> | undefined;
  return {
    client: new Proxy({} as Client, {
      get:
        (_, method: keyof Client) =>
        async (...args: unknown[]) => {
          client ??= import("@the-vibe-company/openboard").then(({ createClient }) => createClient(connection));
          const invoke = (await client)[method] as (...args: unknown[]) => Promise<unknown>;
          return invoke(...args);
        },
    }),
    async *tail(input) {
      const { tail } = await import("@the-vibe-company/openboard");
      yield* tail({ ...input, ...connection });
    },
  };
}
