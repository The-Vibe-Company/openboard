import type { deleteChannel, OutputOf } from "@openboard/contract";

export interface ChannelDeleted {
  readonly id: number;
  readonly type: "ob.channel.deleted";
  readonly at: number;
  readonly thread: null;
  readonly message: null;
  readonly channel: string;
  readonly actor: string;
  readonly principal: string;
  readonly visibility: 2;
  readonly payload: Readonly<Omit<OutputOf<typeof deleteChannel>, "deleted">>;
}
