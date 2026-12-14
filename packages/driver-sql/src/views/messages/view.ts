import type { Message } from "@openboard/contract";
import { storedMessage } from "@openboard/core";

/** A stored `messages.view` (or event `view`) as the board answers it: legacy task views gain null `assignedBy`/`needsBy`. */
export function parseMessage(stored: unknown): Message {
  return storedMessage(JSON.parse(String(stored)) as Message);
}
