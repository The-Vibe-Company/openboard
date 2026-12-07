import { archiveChannel, BoardError, type Channel, unarchiveChannel } from "@openboard/contract";
import { isoTime } from "@openboard/core";
import type { BoardWriter } from "@openboard/ports";
import { keepInsideCan } from "../../auth/access.ts";
import { currentAuthority } from "../grants/authority.ts";
import type { BoardContext, Handler } from "../index.ts";

export async function activeChannel(writer: BoardWriter, path: string | undefined): Promise<Channel | null> {
  if (path === undefined) return null;
  const channel = await writer.channel(path);
  checkChannelArchive(path, channel?.archivedAt);
  return channel;
}

export function checkChannelArchive(path: string, archivedAt: string | undefined): void {
  if (archivedAt !== undefined) {
    throw new BoardError("channel_archived", `Channel ${path} is archived.`, {
      next: [{ kind: "run", argv: ["ob", "channels", "unarchive", path] }],
    });
  }
}

async function setArchived(ctx: BoardContext, path: string, archived: boolean) {
  const operation = archived ? archiveChannel : unarchiveChannel;
  ctx.debitWrite();
  return ctx.board.write(async (writer) => {
    const current = await currentAuthority(ctx.by, writer, "updating", ctx.now);
    await keepInsideCan(operation, { path }, current.by, writer);
    const found = await writer.channel(path);
    if (!found) throw new BoardError("channel_not_found", `No channel named ${path}.`);
    const { archivedAt, ...channel } = found;
    if ((archivedAt !== undefined) === archived) return { channel: found, changed: false };
    const at = ctx.now();
    const { actor, principal } = ctx.by;
    await writer.append([
      {
        id: writer.head + 1,
        type: archived ? "ob.channel.archived" : "ob.channel.unarchived",
        at,
        thread: null,
        message: null,
        channel: path,
        actor,
        principal,
        visibility: 2,
        payload: { path },
      },
    ]);
    return { channel: archived ? { ...channel, archivedAt: isoTime(at) } : channel, changed: true };
  });
}

export const archiveChannelHandler: Handler<typeof archiveChannel> = async (ctx, { path }) => {
  const { channel, changed } = await setArchived(ctx, path, true);
  return { channel, archived: changed };
};

export const unarchiveChannelHandler: Handler<typeof unarchiveChannel> = async (ctx, { path }) => {
  const { channel, changed } = await setArchived(ctx, path, false);
  return { channel, unarchived: changed };
};
