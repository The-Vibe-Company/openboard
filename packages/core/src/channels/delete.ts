import { type Author, BoardError, type Channel } from "@openboard/contract";

export interface ChannelDeleted {
  readonly id: number;
  readonly type: "ob.channel.deleted";
  readonly at: number;
  readonly thread: null;
  readonly message: null;
  readonly channel: string;
  readonly actor: string;
  readonly principal: string;
  /** Like `channel.created`, it concerns no message and appears only with all=true. */
  readonly visibility: 1;
  readonly payload: { readonly channel: string; readonly by: Author };
}

/** What a channel still holds, read under the board lock. */
export interface ChannelContents {
  /** Messages in the channel that are not tombstones. */
  readonly live: number;
  /** Whether another channel sits below this path. */
  readonly children: boolean;
}

/**
 * Remove an empty channel from the board's list. Tombstones stay as they are: deleted messages keep their IDs and
 * answer `message_deleted`, and their channel no longer appears in `GET /channels`.
 */
export function decideDeleteChannel(
  state: { readonly head: number; readonly existing: Channel | null; readonly contents: ChannelContents },
  path: string,
  { by, now }: { readonly by: Author; readonly now: number },
): ChannelDeleted {
  if (!state.existing) throw new BoardError("channel_not_found", `Couldn't find channel ${path}.`);
  if (state.contents.children) {
    throw new BoardError("channel_not_empty", `${path} has channels below it`, {
      hint: "Delete the channels below it first.",
      next: [{ kind: "run", argv: ["ob", "channels", `${path}/`] }],
    });
  }
  if (state.contents.live > 0) {
    const count = state.contents.live === 1 ? "1 message that is" : `${state.contents.live} messages that are`;
    throw new BoardError("channel_not_empty", `${path} still has ${count} not deleted`, {
      hint: "Delete or move its messages first; tombstones do not count.",
      next: [{ kind: "run", argv: ["ob", "messages", path] }],
    });
  }
  return {
    id: state.head + 1,
    type: "ob.channel.deleted",
    at: now,
    thread: null,
    message: null,
    channel: path,
    actor: by.actor,
    principal: by.principal,
    visibility: 1,
    payload: { channel: path, by },
  };
}
