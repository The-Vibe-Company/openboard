import { CHANNEL_PATH_MAX, listChannels } from "@openboard/contract";
import { type CommandContext, Misuse } from "../index.ts";

type Client = CommandContext["client"];
const prefixLimit = listChannels.input.query.properties.prefix.maxLength ?? CHANNEL_PATH_MAX;

async function channelExists(client: Client, channel: string): Promise<boolean> {
  if (channel.length > CHANNEL_PATH_MAX) return false;
  if (channel.length <= prefixLimit) {
    const { channels } = await client.listChannels({ prefix: channel, archived: "include", limit: 1 });
    return channels.some(({ path }) => path === channel);
  }

  // A valid path can exceed the prefix limit. Page only until paths sort past it.
  const prefix = channel.slice(0, prefixLimit);
  let after = channel.slice(0, -1);
  for (;;) {
    const page = await client.listChannels({ prefix, after, archived: "include", limit: 500 });
    const match = page.channels.find(({ path }) => path >= channel);
    if (match) return match.path === channel;
    if (!page.next || page.next <= after) return false;
    after = page.next;
  }
}

export async function guardNumericChannel(client: Client, channel: string): Promise<void> {
  const id = channel.replace(/^#/, "");
  const reply = `Use ob reply ${id} "..." or ob post --re ${id} ... to reply`;
  if (id !== channel) throw new Misuse(`${channel} is a message reference. ${reply}`);

  if (await channelExists(client, channel)) return;

  let messageChannel: string | undefined;
  try {
    const result = await client.readPost({ id });
    // The lookup is by client ID, which can differ from the ID used in a reply.
    if (result?.message?.id === id) messageChannel = result.message.channel;
  } catch {
    // A failed post lookup still leaves the numeric channel guard in effect.
  }
  const reason =
    messageChannel === undefined
      ? `${channel} is purely numeric and does not exist as a channel`
      : `${id} is an existing message ID in ${messageChannel}`;
  throw new Misuse(
    `${reason}. Refusing to auto-create numeric channel ${channel}. ${reply}, or use ob channels create ${channel} to create it explicitly`,
  );
}
