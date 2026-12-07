import type { Channel } from "@openboard/contract";
import type { ChannelContents, ChannelCreated, ChannelDeleted } from "@openboard/core";
import type { BoardKeys, BoardScope, BoardView, BoardWriter, ChannelsQuery } from "@openboard/ports";
import type { Db, Dialect, Row } from "../db.ts";
import { type Fragment, query, sql } from "../sql.ts";

/** Paths compare and sort by code point on both engines (Postgres's built-in `ucs_basic`), as SQLite and upstream do. */
export const codePointOrder: Fragment = Object.freeze({
  fragment: (dialect: Dialect) => (dialect.name === "postgres" ? " COLLATE ucs_basic" : ""),
});

/**
 * The page's filters sit in the join, so the board's row (and its head) comes back even when no channel matches.
 * An absent prefix or `after` is bound as "": every path starts with it and sorts after it.
 * Only the bounded variant adds an upper comparison so both bounds can be index conditions.
 */
export const channelStatements = {
  findChannel: sql`SELECT path, last_index, messages, threads FROM channels
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND path = ${"path"}`,
  insertChannel: sql`INSERT INTO channels (org_id, board_id, path, created_at)
    VALUES (${"orgId"}, ${"boardId"}, ${"path"}, ${"at"})`,
  deleteChannel: sql`DELETE FROM channels WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND path = ${"path"}`,
  /** Tombstones (`deleted = 1`) do not keep a channel. */
  liveChannelMessages: sql`SELECT COUNT(*) AS live FROM messages
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND channel = ${"path"} AND deleted = 0`,
  /** `below` is the path and a slash, `belowEnd` the path and "0", the next code point after the slash. */
  childChannel: sql`SELECT path FROM channels
    WHERE org_id = ${"orgId"} AND board_id = ${"boardId"} AND path${codePointOrder} >= ${"below"}
      AND path${codePointOrder} < ${"belowEnd"} LIMIT 1`,
  listChannels: sql`SELECT boards.head, channels.path, channels.last_index, channels.messages, channels.threads
    FROM boards LEFT JOIN channels ON channels.board_id = boards.id AND channels.path${codePointOrder} > ${"after"}
      AND channels.path${codePointOrder} >= ${"prefix"}
    WHERE boards.id = ${"boardId"} AND boards.org_id = ${"orgId"} ORDER BY channels.path${codePointOrder} LIMIT ${"limit"}`,
  listChannelsBounded: sql`SELECT boards.head, channels.path, channels.last_index, channels.messages, channels.threads
    FROM boards LEFT JOIN channels ON channels.board_id = boards.id AND channels.path${codePointOrder} > ${"after"}
      AND channels.path${codePointOrder} >= ${"prefix"} AND channels.path${codePointOrder} < ${"prefixEnd"}
    WHERE boards.id = ${"boardId"} AND boards.org_id = ${"orgId"} ORDER BY channels.path${codePointOrder} LIMIT ${"limit"}`,
};

/** Advance the last scalar that can be incremented, discarding any trailing U+10FFFFs. */
function channelPrefixEnd(prefix: string): string | undefined {
  const scalars = [...prefix];
  while (scalars.length) {
    const scalar = scalars.pop()?.codePointAt(0);
    if (scalar === undefined || scalar === 0x10ffff) continue;
    // U+D800 through U+DFFF are surrogate code units, outside the scalar range.
    return scalars.join("") + String.fromCodePoint(scalar === 0xd7ff ? 0xe000 : scalar + 1);
  }
  return undefined;
}

function channelView(row: Row): Channel | null {
  if (typeof row.path !== "string") return null;
  return {
    path: row.path,
    lastIndex: Number(row.last_index ?? 0),
    messages: Number(row.messages),
    threads: Number(row.threads),
  };
}

export async function findChannel(tx: Db, dialect: Dialect, keys: BoardKeys, path: string): Promise<Channel | null> {
  const [row] = await query(tx, dialect, channelStatements.findChannel, { ...keys, path });
  return row ? channelView(row) : null;
}

export async function foldChannelCreated(tx: Db, dialect: Dialect, keys: BoardKeys, event: ChannelCreated) {
  await query(tx, dialect, channelStatements.insertChannel, { ...keys, path: event.channel, at: event.at });
}

export async function foldChannelDeleted(tx: Db, dialect: Dialect, keys: BoardKeys, event: ChannelDeleted) {
  await query(tx, dialect, channelStatements.deleteChannel, { ...keys, path: event.channel });
}

/** What keeps a channel from being deleted, read in the caller's transaction. */
export async function channelContents(
  tx: Db,
  dialect: Dialect,
  keys: BoardKeys,
  path: string,
): Promise<ChannelContents> {
  const [count] = await query(tx, dialect, channelStatements.liveChannelMessages, { ...keys, path });
  const children = await query(tx, dialect, channelStatements.childChannel, {
    ...keys,
    below: `${path}/`,
    belowEnd: `${path}0`,
  });
  return { live: Number(count?.live ?? 0), children: children.length > 0 };
}

/** The channel reads a board write makes under its lock. */
export function channelWriter(
  tx: Db,
  dialect: Dialect,
  keys: BoardKeys,
): Pick<BoardWriter, "channel" | "channelContents"> {
  return {
    channel: (path) => findChannel(tx, dialect, keys, path),
    channelContents: (path) => channelContents(tx, dialect, keys, path),
  };
}

/** Read the counts and the board head from the same snapshot, including for an empty board. */
export function channelReads(db: Db, dialect: Dialect, scope: BoardScope): Pick<BoardView, "listChannels"> {
  return {
    async listChannels({ prefix: input = "", after = "", limit }: ChannelsQuery) {
      // The Postgres client replaces lone surrogates when it encodes text as UTF-8.
      const prefix = dialect.name === "postgres" ? input.toWellFormed() : input;
      const prefixEnd = channelPrefixEnd(prefix);
      const params = {
        after,
        prefix,
        boardId: scope.boardId,
        orgId: scope.orgId,
        limit,
      };
      const rows =
        prefixEnd === undefined
          ? await query(db, dialect, channelStatements.listChannels, params)
          : await query(db, dialect, channelStatements.listChannelsBounded, { ...params, prefixEnd });
      const channels = rows.map(channelView).filter((channel) => channel !== null);
      return { channels, head: Number(rows[0]?.head ?? 0) };
    },
  };
}
