import { BoardError } from "@openboard/contract";
import type { CommandContext } from "../index.ts";

/** What `ob post`'s own options mean in its reference. */
export const postOptions = Object.freeze({
  attach: "A local file of at most 4 MB; repeatable up to ten files.",
  "create-channel": "Post to a purely numeric channel that does not exist yet, creating it.",
});

/**
 * `ob post 28159 "text"` once created a channel named 28159 when a reply to message 28159 was meant (issue #1041).
 * A purely numeric channel is posted to only when it exists already or `--create-channel` asks for it.
 */
export async function checkNumericChannel(ctx: CommandContext, channel: unknown, text: unknown): Promise<void> {
  if (typeof channel !== "string" || !/^\d+$/.test(channel)) return;
  if (await channelExists(ctx, channel)) return;
  const reply = typeof text === "string" ? ["ob", "post", "--re", channel, text] : ["ob", "post", "--re", channel];
  throw new BoardError("invalid_request", `no channel is named ${channel}, which looks like a message ID`, {
    hint: `To reply to message ${channel}, use --re. To create a channel named ${channel}, add --create-channel.`,
    next: [{ kind: "run", argv: reply }],
  });
}

/** A caller that cannot list channels cannot tell; it is refused like a missing channel and can add the flag. */
async function channelExists(ctx: CommandContext, channel: string): Promise<boolean> {
  try {
    const { channels } = await ctx.client.listChannels({ prefix: channel, limit: 1 });
    return channels[0]?.path === channel;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "forbidden") return false;
    throw error;
  }
}
