import { BoardError, type Channel, type createChannel, type listChannels } from "@openboard/contract";
import { channels, formatId } from "@openboard/core";
import type { BoardView, ChannelsQuery } from "@openboard/ports";
import { canReadChannel, keepInsideCan, unrestrictedLocalOwner } from "../auth/access.ts";
import { credentialKind, memberOf, type Principal } from "../deps.ts";
import { currentAuthority } from "./grants/authority.ts";
import type { Handler } from "./index.ts";

/** One page of channels; `next` is the last path shown when one more matched, as upstream pages them. */
export const listChannelsHandler: Handler<typeof listChannels> = async (ctx, input) => {
  const limit = input.limit ?? 100;
  const query = {
    ...(input.prefix === undefined ? {} : { prefix: input.prefix }),
    ...(input.after === undefined ? {} : { after: input.after }),
    limit: limit + 1,
  };
  const { channels, head } = unrestrictedLocalOwner(ctx.by)
    ? await ctx.board.listChannels(query)
    : await readableChannels(ctx.board, query, ctx.reauthorize);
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

export async function readableChannels(
  board: Pick<BoardView, "listChannels">,
  query: ChannelsQuery,
  reauthorize: () => Promise<Principal>,
) {
  let channels: Channel[] = [];
  let after = query.after;
  let head = 0;
  do {
    const fetched = await board.listChannels({ ...query, after });
    head = fetched.head;
    const by = await reauthorize();
    channels = channels.concat(fetched.channels).filter(({ path }) => canReadChannel(by, path));
    if (channels.length >= query.limit || fetched.channels.length < query.limit) break;
    after = fetched.channels.at(-1)?.path;
  } while (after !== undefined);
  return { channels: channels.slice(0, query.limit), head };
}
