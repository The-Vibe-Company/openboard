import { BoardError } from "@openboard/contract";

export function noInbox(): never {
  throw new BoardError("no_inbox", "this board keeps no inboxes");
}
