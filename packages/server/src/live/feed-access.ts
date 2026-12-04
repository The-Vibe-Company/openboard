import type { BoardView } from "@openboard/ports";
import { canReadChannel } from "../auth/access.ts";
import type { Principal } from "../deps.ts";

type FeedEvents = Awaited<ReturnType<BoardView["readEvents"]>>["events"];

export function feedVisibleTo(events: FeedEvents, by: Principal, everywhere: boolean): FeedEvents {
  if (everywhere) return events;
  const readable = new Map<string, boolean>();
  return events.filter((event) => {
    if (event.type === "actor.seen") return false;
    const cached = readable.get(event.channel);
    if (cached !== undefined) return cached;
    const allowed = canReadChannel(by, event.channel);
    readable.set(event.channel, allowed);
    return allowed;
  });
}

export async function readStablePage<P extends { retry?: boolean }>(read: () => Promise<P>, signal: AbortSignal) {
  let page = await read();
  while (page.retry && !signal.aborted) page = await read();
  return page;
}
