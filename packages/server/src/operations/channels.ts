import {
  BoardError,
  type Channel,
  type createChannel,
  type deleteChannel,
  type listChannels,
} from "@openboard/contract";
import { channels, decideDeleteChannel, formatId } from "@openboard/core";
import type { BoardView, ChannelsQuery } from "@openboard/ports";
import { canListMentionActors, canReadChannel, keepInsideCan, unrestrictedLocalOwner } from "../auth/access.ts";
import { credentialKind, memberOf, type Principal } from "../deps.ts";
import { currentAuthority } from "./grants/authority.ts";
import type { BoardContext, Handler } from "./index.ts";

const CHANNEL_SCAN_BATCHES = 20;

/** One page of channels; `next` is the last path shown when one more matched, as upstream pages them. */
export const listChannelsHandler: Handler<typeof listChannels> = async (ctx, input) => {
  const limit = input.limit ?? 100;
  const query = {
    ...(input.prefix === undefined ? {} : { prefix: input.prefix }),
    ...(input.after === undefined ? {} : { after: input.after }),
    limit: limit + 1,
  };
  const { channels, head } = await readableChannels(ctx, query);
  const page = channels.slice(0, limit);
  return { channels: page, cursor: formatId(head), next: channels.length > limit ? (page.at(-1)?.path ?? null) : null };
};

const privateAccess = { access: { permission: "manage", channel: "fromInput" } } as const;

function privateCreator(by: Principal) {
  if (by[credentialKind] === "connection") {
    return { kind: "connection", connection: by.principal.slice("ob:conn:".length) } as const;
  }
  if (by[credentialKind] === "local" || by[memberOf]) {
    return { kind: "user", userId: by.principal.slice("ob:user:".length), email: null } as const;
  }
  throw new BoardError("forbidden", "private channel creation needs a direct connection or a person");
}

export const createChannelHandler: Handler<typeof createChannel> = async (ctx, { path, private: isPrivate }) => {
  const creator = isPrivate ? privateCreator(ctx.by) : null;
  if (creator) await keepInsideCan(privateAccess, { path }, ctx.by, ctx.board);
  ctx.debitWrite();
  return ctx.board.write(async (writer) => {
    const current = creator ? await currentAuthority(ctx.by, writer, "creating", ctx.now) : null;
    if (current) await keepInsideCan(privateAccess, { path }, current.by, ctx.board);
    const existing = await writer.channel(path);
    const { events, ...result } = channels.decideCreate({ head: writer.head, existing }, path, {
      by: ctx.by,
      now: ctx.now(),
    });
    const [event] = events;
    if (!event) return result;
    if (creator && current) {
      const grants = channels.privateChannelGrants(path, creator, await writer.listGrants(), current.authority);
      await writer.append([event, ...channels.privateChannelEvents(event, await writer.nextGrant(), grants)]);
    } else {
      await writer.append(events);
    }
    return result;
  });
};

/** Removes an empty channel under the board lock; the pipeline already checked manage at the path. */
export const deleteChannelHandler: Handler<typeof deleteChannel> = async (ctx, { path }) => {
  ctx.debitWrite();
  return ctx.board.write(async (writer) => {
    const existing = await writer.channel(path);
    const contents = await writer.channelContents(path);
    const event = decideDeleteChannel({ head: writer.head, existing, contents }, path, { by: ctx.by, now: ctx.now() });
    await writer.append([event]);
    return { path };
  });
};

export async function readableChannels(
  ctx: Pick<BoardContext, "by" | "reauthorize" | "signal" | "shutdown"> & {
    board: Pick<BoardView, "listChannels">;
  },
  query: ChannelsQuery,
) {
  let channels: Channel[] = [];
  let after = query.after;
  let by = ctx.by;
  checkDiscoveryRead(ctx);
  if (unrestrictedLocalOwner(by)) return ctx.board.listChannels(query);
  for (let batch = 0; batch < CHANNEL_SCAN_BATCHES; batch++) {
    checkDiscoveryRead(ctx);
    const limit = canListMentionActors(by) ? query.limit : Math.max(query.limit, 100);
    const fetched = await ctx.board.listChannels({ ...query, after, limit });
    checkDiscoveryRead(ctx);
    by = await ctx.reauthorize();
    checkDiscoveryRead(ctx);
    if (batch === 0 && limit === query.limit && canListMentionActors(by)) return fetched;
    channels = channels.concat(fetched.channels).filter(({ path }) => canReadChannel(by, path));
    if (channels.length >= query.limit || fetched.channels.length < limit) {
      return { channels: channels.slice(0, query.limit), head: fetched.head };
    }
    after = fetched.channels.at(-1)?.path;
  }
  // The public pagination token is a path. A hidden path cannot be used to resume.
  throw new BoardError("unavailable", "channel discovery scan limit reached", {
    hint: "Retry with a narrower prefix.",
  });
}

export function checkDiscoveryRead(ctx: Pick<BoardContext, "signal" | "shutdown">) {
  ctx.signal.throwIfAborted();
  if (ctx.shutdown.aborted) throw new BoardError("unavailable", "the instance is draining");
}
