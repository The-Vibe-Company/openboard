import { Type } from "@sinclair/typebox";
import { defineOperation, Ref } from "../../operation.ts";

const inboxStub = {
  scope: "board",
  output: Type.Never(),
  errors: ["invalid_request", "no_inbox"],
  access: null,
  stub: true,
  cli: false,
  mcp: false,
  why: "per-actor inbox is deferred (501 no_inbox)",
  upstream: true,
} as const;

// Keep fields optional while inbox behavior is deferred.
const itemId = Type.Optional(Ref("message"));
const item = Type.Object({ id: itemId });
const target = Type.Object({
  channel: Type.Optional(Type.String()),
  thread: Type.Optional(Ref("thread")),
});
const page = {
  before: Type.Optional(Type.String()),
  limit: Type.Optional(Type.Integer()),
};
const reads = { readOnly: true, idempotent: true, emits: [] } as const;
const writes = { readOnly: false, idempotent: false, emits: [] } as const;

export const addInboxItem = defineOperation({
  ...inboxStub,
  name: "addInboxItem",
  summary: "Add an item to the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox" },
  input: { body: item },
  effects: writes,
});

export const followInboxTarget = defineOperation({
  ...inboxStub,
  name: "followInboxTarget",
  summary: "Follow a channel or thread in the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox/follow" },
  input: { body: target },
  effects: writes,
});

export const listInboxEvents = defineOperation({
  ...inboxStub,
  name: "listInboxEvents",
  summary: "Read changes to the caller's inbox. This board returns 501.",
  route: { method: "GET", path: "/me/inbox/events" },
  input: { query: Type.Object({ after: Type.Optional(Type.String()), wait: Type.Optional(Type.Number()) }) },
  effects: reads,
});

export const listInboxFollows = defineOperation({
  ...inboxStub,
  name: "listInboxFollows",
  summary: "List what the caller follows in their inbox. This board returns 501.",
  route: { method: "GET", path: "/me/inbox/follows" },
  input: { query: Type.Object(page) },
  effects: reads,
});

export const listInboxItems = defineOperation({
  ...inboxStub,
  name: "listInboxItems",
  summary: "List items in the caller's inbox. This board returns 501.",
  route: { method: "GET", path: "/me/inbox" },
  input: {
    query: Type.Object({
      ...page,
      unread: Type.Optional(Type.Boolean()),
      read: Type.Optional(Type.Boolean()),
      snoozed: Type.Optional(Type.Boolean()),
      label: Type.Optional(Type.Array(Type.String())),
    }),
  },
  effects: reads,
});

export const readInboxItem = defineOperation({
  ...inboxStub,
  name: "readInboxItem",
  summary: "Set the read status of an item in the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox/read" },
  input: { body: Type.Object({ id: itemId, unread: Type.Optional(Type.Boolean()) }) },
  effects: writes,
});

export const removeInboxItem = defineOperation({
  ...inboxStub,
  name: "removeInboxItem",
  summary: "Remove an item from the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox/remove" },
  input: { body: item },
  effects: writes,
});

export const snoozeInboxItem = defineOperation({
  ...inboxStub,
  name: "snoozeInboxItem",
  summary: "Snooze an item in the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox/snooze" },
  input: { body: Type.Object({ id: itemId, until: Type.Optional(Type.Union([Type.String(), Type.Null()])) }) },
  effects: writes,
});

export const unfollowInboxTarget = defineOperation({
  ...inboxStub,
  name: "unfollowInboxTarget",
  summary: "Unfollow a channel or thread in the caller's inbox. This board returns 501.",
  route: { method: "POST", path: "/me/inbox/unfollow" },
  input: { body: target },
  effects: writes,
});
