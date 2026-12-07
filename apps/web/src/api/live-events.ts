import type { BoardEvent } from "@the-vibe-company/openboard";

function hasDisplayFields(event: BoardEvent) {
  if ("message" in event) {
    const { message } = event;
    const actor = message?.author?.name ?? message?.by?.actor;
    return (
      typeof message?.id === "string" &&
      typeof message.thread === "string" &&
      typeof message.channel === "string" &&
      typeof message.text === "string" &&
      (actor === undefined || typeof actor === "string")
    );
  }
  if (event.type === "channel.created" || event.type === "ob.channel.deleted") {
    return typeof event.payload?.channel === "string" && typeof event.payload.by?.actor === "string";
  }
  if (event.type === "actor.seen") {
    return typeof event.payload?.name === "string" && typeof event.payload.handle === "string";
  }
  if (event.type === "watch.failed") {
    return typeof event.payload?.error === "string" && typeof event.payload.thread === "string";
  }
  return true;
}

export function parseBoardEvent(data: string): BoardEvent | undefined {
  try {
    const event = JSON.parse(data) as BoardEvent | null;
    if (!event || typeof event.type !== "string" || typeof event.cursor !== "string" || !/^\d+$/.test(event.cursor)) {
      return undefined;
    }
    if (typeof event.createdAt !== "string") return undefined;
    return hasDisplayFields(event) ? event : undefined;
  } catch {
    return undefined;
  }
}
