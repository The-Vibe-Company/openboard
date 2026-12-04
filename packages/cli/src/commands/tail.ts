import type { BoardEvent } from "@the-vibe-company/openboard";
import { messageLine } from "../output.ts";
import { nonMessageEventLine, parseEventArgs } from "./event-filters/index.ts";
import { type Command, Misuse } from "./index.ts";

const LAST = /^[1-9]\d{0,2}$/;

const LAST_USAGE = "--last takes a whole number from 1 to 100";

/** An event on one line, as upstream's `vb tail`: `#4  dev  fixer-2: hi`, led by its type unless it is a post. */
function eventLine(event: BoardEvent): string {
  if (!("message" in event)) return nonMessageEventLine(event);
  const { message } = event;
  const line = `#${message.id}  ${message.channel}  ${messageLine(message).slice(`#${message.id}  `.length)}`;
  return event.type === "message.posted" ? line : `${event.type}  ${line}`;
}

export const tailCommand: Command = {
  async run(ctx) {
    const {
      positional: [channel, ...extraChannels],
      filters,
      extra,
    } = parseEventArgs(ctx, { "--last": LAST_USAGE });
    if (channel === "" || extraChannels.length > 0) throw new Misuse("expected at most one channel");
    const value = extra["--last"];
    if (value !== undefined && (!LAST.test(value) || Number(value) > 100)) throw new Misuse(LAST_USAGE);
    const last = value === undefined ? undefined : Number(value);
    const { signal, release } = ctx.interrupt();
    try {
      for await (const event of ctx.tail({ channel, ...filters, last, signal })) {
        const line = ctx.json ? JSON.stringify(event) : eventLine(event);
        if (ctx.json && ctx.output.write) {
          if (!(await ctx.output.write(line, signal))) break;
        } else ctx.output.out(line);
      }
      return signal.aborted ? 130 : 0;
    } finally {
      release();
    }
  },
};
