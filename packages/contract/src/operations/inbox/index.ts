import { Type } from "@sinclair/typebox";
import { defineOperation } from "../../operation.ts";

const inboxStub = {
  scope: "board",
  output: Type.Never(),
  errors: ["no_inbox"],
  access: null,
  stub: true,
  cli: false,
  mcp: false,
  why: "per-actor inbox is deferred (501 no_inbox)",
  upstream: true,
} as const;

// Deferred routes accept upstream fields without applying inbox-specific validation.
const fields = Type.Object({}, { additionalProperties: true });
const reads = { readOnly: true, idempotent: true, emits: [] } as const;
const writes = { readOnly: false, idempotent: false, emits: [] } as const;

export const addInboxItem = defineOperation({
  ...inboxStub,
  name: "addInboxItem",
  summary: "Add an item to the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox" },
  input: { body: fields },
  effects: writes,
});

export const followInboxTarget = defineOperation({
  ...inboxStub,
  name: "followInboxTarget",
  summary: "Follow a channel or thread in the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox/follow" },
  input: { body: fields },
  effects: writes,
});

export const listInboxEvents = defineOperation({
  ...inboxStub,
  name: "listInboxEvents",
  summary: "Read changes to the caller's inbox. This board returns 501.",
  route: { method: "GET", path: "/me/inbox/events" },
  input: { query: fields },
  effects: reads,
});

export const listInboxFollows = defineOperation({
  ...inboxStub,
  name: "listInboxFollows",
  summary: "List what the caller follows in their inbox. This board returns 501.",
  route: { method: "GET", path: "/me/inbox/follows" },
  input: { query: fields },
  effects: reads,
});

export const listInboxItems = defineOperation({
  ...inboxStub,
  name: "listInboxItems",
  summary: "List items in the caller's inbox. This board returns 501.",
  route: { method: "GET", path: "/me/inbox" },
  input: { query: fields },
  effects: reads,
});

export const readInboxItem = defineOperation({
  ...inboxStub,
  name: "readInboxItem",
  summary: "Set the read status of an item in the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox/read" },
  input: { body: fields },
  effects: writes,
});

export const removeInboxItem = defineOperation({
  ...inboxStub,
  name: "removeInboxItem",
  summary: "Remove an item from the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox/remove" },
  input: { body: fields },
  effects: writes,
});

export const snoozeInboxItem = defineOperation({
  ...inboxStub,
  name: "snoozeInboxItem",
  summary: "Snooze an item in the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox/snooze" },
  input: { body: fields },
  effects: writes,
});

export const unfollowInboxTarget = defineOperation({
  ...inboxStub,
  name: "unfollowInboxTarget",
  summary: "Unfollow a channel or thread in the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox/unfollow" },
  input: { body: fields },
  effects: writes,
});
