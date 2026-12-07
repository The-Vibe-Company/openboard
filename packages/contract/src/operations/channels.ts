import { Type } from "@sinclair/typebox";
import { Channel } from "../entities/channels.ts";
import { CHANNEL_PATH_MAX, ChannelPath } from "../entities/messages.ts";
import { defineOperation } from "../operation.ts";

/** Upstream's page size when a list of channels names none. */
const CHANNELS_PAGE_DEFAULT = 100;

export const listChannels = defineOperation({
  name: "listChannels",
  operationId: "channels",
  summary: "List the board's channels a page at a time, or those whose path starts with a prefix.",
  route: { method: "GET", path: "/channels" },
  scope: "board",
  input: {
    query: Type.Object(
      {
        archived: Type.Optional(
          Type.Union([Type.Literal("exclude"), Type.Literal("include"), Type.Literal("only")], {
            description: "Filter archived channels. Defaults to exclude.",
          }),
        ),
        prefix: Type.Optional(Type.String({ minLength: 1, maxLength: 501 })),
        after: Type.Optional(Type.String({ minLength: 1, maxLength: CHANNEL_PATH_MAX })),
        limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500, default: CHANNELS_PAGE_DEFAULT })),
      },
      { additionalProperties: false },
    ),
  },
  output: Type.Object({
    channels: Type.Array(Channel),
    cursor: Type.String(),
    /** The `after` of the next page, or null on the last one. */
    next: Type.Union([Type.String(), Type.Null()]),
  }),
  errors: ["invalid_request"],
  access: { permission: "read", channel: "any" },
  effects: { readOnly: true, idempotent: true, emits: [] },
  cli: { command: ["channels"], args: ["prefix"] },
  mcp: { tool: "list_channels" },
  upstream: true,
});

export const createChannel = defineOperation({
  name: "createChannel",
  summary: "Create a channel before anyone posts to it, optionally granting access only to its creator.",
  route: { method: "POST", path: "/channels" },
  scope: "board",
  input: {
    body: Type.Object({ path: ChannelPath, private: Type.Optional(Type.Boolean()) }, { additionalProperties: false }),
  },
  output: Type.Object({ channel: Channel, created: Type.Boolean() }),
  status: { createdWhen: "created" },
  errors: ["invalid_request", "forbidden", "channel_granted", "channel_archived"],
  access: { permission: "post", channel: "fromInput" },
  effects: { readOnly: false, idempotent: true, emits: ["channel.created", "ob.grant.created"] },
  cli: { command: ["channels", "create"], args: ["path"], options: { private: "private" } },
  mcp: { tool: "create_channel" },
  upstream: true,
});

export const archiveChannel = defineOperation({
  name: "archiveChannel",
  summary: "Archive a channel and make its history read-only.",
  route: { method: "POST", path: "/x/channels/archive" },
  scope: "board",
  input: { body: Type.Object({ path: ChannelPath }, { additionalProperties: false }) },
  output: Type.Object({ channel: Channel, archived: Type.Boolean() }),
  errors: ["invalid_request", "forbidden", "channel_not_found"],
  access: { permission: "manage", channel: "fromInput" },
  effects: { readOnly: false, idempotent: true, emits: ["ob.channel.archived"] },
  cli: { command: ["channels", "archive"], args: ["path"] },
  mcp: { tool: "archive_channel" },
  upstream: false,
});

export const unarchiveChannel = defineOperation({
  name: "unarchiveChannel",
  summary: "Restore write access to an archived channel.",
  route: { method: "POST", path: "/x/channels/unarchive" },
  scope: "board",
  input: { body: Type.Object({ path: ChannelPath }, { additionalProperties: false }) },
  output: Type.Object({ channel: Channel, unarchived: Type.Boolean() }),
  errors: ["invalid_request", "forbidden", "channel_not_found"],
  access: { permission: "manage", channel: "fromInput" },
  effects: { readOnly: false, idempotent: true, emits: ["ob.channel.unarchived"] },
  cli: { command: ["channels", "unarchive"], args: ["path"] },
  mcp: { tool: "unarchive_channel" },
  upstream: false,
});

export const deletedChannelPayload = {
  path: ChannelPath,
  messages: Type.Integer({ minimum: 0 }),
  tasks: Type.Integer({ minimum: 0 }),
  schedules: Type.Integer({ minimum: 0 }),
};

export const deleteChannel = defineOperation({
  name: "deleteChannel",
  summary: "Delete an exact channel, using force to remove its messages, tasks and pending schedules.",
  route: { method: "POST", path: "/x/channels/delete" },
  scope: "board",
  input: {
    body: Type.Object({ path: ChannelPath, force: Type.Optional(Type.Boolean()) }, { additionalProperties: false }),
  },
  output: Type.Object({ ...deletedChannelPayload, deleted: Type.Boolean() }),
  errors: [
    "invalid_request",
    "forbidden",
    "channel_not_found",
    "channel_not_empty",
    "channel_has_dependents",
    "grant_lockout",
  ],
  access: { permission: "manage", channel: "fromInput" },
  effects: { readOnly: false, idempotent: false, emits: ["ob.channel.deleted", "ob.grant.revoked"] },
  cli: { command: ["channels", "delete"], args: ["path"], options: { force: "force" } },
  mcp: { tool: "delete_channel" },
  upstream: false,
});
