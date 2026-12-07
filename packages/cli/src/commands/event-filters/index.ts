import type { BoardEvent } from "@the-vibe-company/openboard";
import type { CommandContext } from "../index.ts";
import { Misuse } from "../index.ts";

type Filters = Pick<
  Parameters<CommandContext["client"]["readEvents"]>[0],
  "all" | "by" | "from" | "label" | "mentions" | "re" | "text"
>;

const filterOptions = { "--by": "by", "--from": "from", "--source": "from", "--re": "re", "--text": "text" } as const;

function filterKey(flag: string) {
  return Object.hasOwn(filterOptions, flag) ? filterOptions[flag as keyof typeof filterOptions] : undefined;
}

/** Collect feed filters alongside the command's own options and keep the flags for a resumed wait. */
export function parseEventArgs(ctx: CommandContext, extraOptions: Readonly<Record<string, string>>) {
  const positional: string[] = [];
  const filters: Filters = {};
  const extra: Record<string, string> = {};
  const filterArgs: string[] = [];
  for (let at = 0; at < ctx.args.length; at++) {
    const word = ctx.args[at] ?? "";
    if (at >= ctx.optionsEnd || !word.startsWith("--")) {
      positional.push(word);
      continue;
    }
    if (word === "--all") {
      filters.all = "true";
      filterArgs.push(word);
      continue;
    }
    const equals = word.indexOf("=");
    const flag = equals < 0 ? word : word.slice(0, equals);
    const next = at + 1 < ctx.optionsEnd ? ctx.args[at + 1] : undefined;
    const following = next !== undefined && !next.startsWith("--") ? next : undefined;
    // A separate mention value contains @. `me` alone can be a channel, including after a global flag.
    if (word === "--mentions" && !following?.includes("@")) {
      if (following !== undefined && !ctx.json) {
        ctx.output.err(
          "warning: Bare --mentions matches you and leaves the following channel or ID in place. Use --mentions @handle to match someone else.",
        );
      }
      filters.mentions = "me";
      filterArgs.push(word);
      continue;
    }
    const key = filterKey(flag);
    const isExtra = Object.hasOwn(extraOptions, flag);
    if (!key && flag !== "--label" && flag !== "--mentions" && !isExtra) throw new Misuse(`unknown option ${word}`);
    const value = equals < 0 ? following : word.slice(equals + 1);
    if (value === undefined || value === "") throw new Misuse(extraOptions[flag] ?? `${flag} takes a value`);
    if (equals < 0) at++;
    if (isExtra) {
      extra[flag] = value;
      continue;
    }
    if (key === "by") filters.by = value.replace(/^@/, "");
    else if (key === "re") filters.re = value.replace(/^#/, "");
    else if (key) filters[key] = value;
    else if (flag === "--label") {
      filters.label ??= [];
      filters.label.push(value);
    } else filters.mentions = value;
    if (equals < 0) filterArgs.push(word, value);
    else filterArgs.push(word);
  }
  return { positional, filters, extra, filterArgs };
}

export function nonMessageEventLine(event: Exclude<BoardEvent, { message: unknown }>): string {
  switch (event.type) {
    case "watch.failed": {
      const { thread, watcher, error } = event.payload;
      return `watch.failed  #${thread}  ${watcher ?? "watcher"}: ${JSON.stringify(error)}`;
    }
    case "actor.seen":
      return `actor.seen  ${event.payload.handle || event.payload.actor}`;
    case "channel.created":
      return `channel.created  ${event.payload.channel}`;
    case "ob.channel.deleted":
      return `ob.channel.deleted  ${event.payload.channel}`;
  }
}
