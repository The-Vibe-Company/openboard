import { Type } from "@sinclair/typebox";
import { ChannelPath } from "../../entities/messages.ts";
import { defineOperation } from "../../operation.ts";
import { deferred, reads, writes } from "./board.ts";

const managedSyncStub = {
  ...deferred,
  scope: "board",
  output: Type.Never(),
  errors: ["no_managed_sync"],
  access: null,
  upstream: true,
} as const;

// Source-specific names are opaque to a board that runs no managed syncs.
const SourceSettings = Type.Object(
  {
    app: Type.String({ maxLength: 100, pattern: "^[^\\s/:]+/[^\\s/:]+$" }),
    channel: Type.String({ minLength: 1, maxLength: 100 }),
    workspace: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
  },
  { additionalProperties: false },
);

export const createSync = defineOperation({
  ...managedSyncStub,
  name: "createSync",
  summary: "Create a managed sync. This board returns 501.",
  route: { method: "POST", path: "/syncs" },
  input: {
    body: Type.Object(
      { channel: ChannelPath, source: Type.String({ pattern: "^[a-z][a-z0-9-]*$" }) },
      { additionalProperties: SourceSettings, maxProperties: 3 },
    ),
  },
  errors: ["invalid_request", "no_managed_sync"],
  effects: writes,
});

export const listManagedSyncs = defineOperation({
  ...managedSyncStub,
  name: "listManagedSyncs",
  operationId: "syncs",
  summary: "List managed syncs. This board returns 501.",
  route: { method: "GET", path: "/syncs" },
  input: { query: Type.Object({ channel: Type.Optional(Type.String()) }) },
  effects: reads,
});

export const removeSync = defineOperation({
  ...managedSyncStub,
  name: "removeSync",
  summary: "Remove a managed sync. This board returns 501.",
  route: { method: "POST", path: "/syncs/:id/remove" },
  input: { params: Type.Object({ id: Type.String() }) },
  effects: writes,
});
