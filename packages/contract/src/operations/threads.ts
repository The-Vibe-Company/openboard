import { Type } from "@sinclair/typebox";
import { ScheduleView } from "../entities/schedules/index.ts";
import { Thread, ThreadSummary } from "../entities/threads.ts";
import { defineOperation, Ref } from "../operation.ts";

import { ChannelFilter, messageFilters } from "./thread-filters.ts";

export const readThread = defineOperation({
  name: "readThread",
  operationId: "message",
  summary: "Read a thread from any of its messages: the root, then the selected replies, oldest first.",
  route: { method: "GET", path: "/messages/:id" },
  scope: "board",
  input: {
    params: Type.Object({ id: Ref("message") }, { additionalProperties: false }),
    query: Type.Object(
      {
        after: Type.Optional(
          Ref("message", { description: "Return replies strictly after this message in the thread." }),
        ),
        limit: Type.Optional(
          Type.Integer({
            minimum: 1,
            maximum: 500,
            description: "Maximum replies: the first after the cursor, or the newest.",
          }),
        ),
      },
      { additionalProperties: false },
    ),
  },
  output: Type.Object({ ...Thread.properties, cursor: Type.String(), schedules: Type.Array(ScheduleView) }),
  errors: ["message_not_found", "invalid_request"],
  access: { permission: "read", channel: "fromMessage" },
  effects: { readOnly: true, idempotent: true, emits: [] },
  cli: false,
  mcp: { tool: "read_thread" },
  why: "`ob read <id>` is hand-written: it shares `ob read` with channels and prints one line per message.",
  upstream: true,
});

export const listThreads = defineOperation({
  name: "listThreads",
  operationId: "threads",
  summary:
    "List the latest threads by activity, oldest first, across readable channels or within a channel or subtree.",
  route: { method: "GET", path: "/threads" },
  scope: "board",
  input: {
    query: Type.Object(
      {
        channel: Type.Optional(ChannelFilter),
        re: Type.Optional(
          Ref("message", { description: "A root ID matches its whole thread. A reply ID matches only that reply." }),
        ),
        from: Type.Optional(
          Type.String({ pattern: "^[^\\u0000]+$", description: "Matching message source, such as board." }),
        ),
        ...messageFilters,
        after: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: 128,
            description: "A decimal cursor or message ID: the threads active after it, the first `limit` of them.",
          }),
        ),
        before: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: 128,
            description:
              "A page's `older`: the threads last active before that page's, the latest `limit` of them. Not with `after`.",
          }),
        ),
        limit: Type.Optional(
          Type.Integer({
            minimum: 1,
            maximum: 500,
            description: "Maximum threads, 50 by default: the latest, or with `after` the first after it.",
          }),
        ),
      },
      { additionalProperties: false },
    ),
  },
  output: Type.Object({
    threads: Type.Array(ThreadSummary),
    cursor: Type.String(),
    older: Type.Optional(
      Type.Union([Type.String(), Type.Null()], {
        description:
          "The `before` for the next older page, as it came, or null when no thread is older. Absent with `after`.",
      }),
    ),
  }),
  errors: ["invalid_request", "invalid_cursor", "message_not_found", "unavailable"],
  access: { permission: "read", channel: "fromInput" },
  effects: { readOnly: true, idempotent: true, emits: [] },
  cli: false,
  mcp: { tool: "list_threads" },
  why: "`ob read <channel>` is hand-written: it renders thread summaries and shares the command with message IDs.",
  upstream: true,
});
