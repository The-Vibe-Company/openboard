import { expect, test } from "bun:test";
import { BoardError } from "@openboard/contract";
import { decideDeleteChannel } from "../../src/channels/delete.ts";

const by = { actor: "ob:user:local-test", principal: "ob:user:local-test", profile: null };
const existing = { path: "28159", lastIndex: 7, messages: 1, threads: 1 };
const empty = { live: 0, children: false };

function refusal(run: () => unknown) {
  try {
    run();
  } catch (error) {
    if (error instanceof BoardError) return { code: error.code, message: error.message };
    throw error;
  }
  throw new Error("expected a refusal");
}

test("an empty channel, tombstones aside, takes one bookkeeping event at the next position", () => {
  expect(decideDeleteChannel({ head: 9, existing, contents: empty }, "28159", { by, now: 42 })).toEqual({
    id: 10,
    type: "ob.channel.deleted",
    at: 42,
    thread: null,
    message: null,
    channel: "28159",
    actor: by.actor,
    principal: by.principal,
    visibility: 1,
    payload: { channel: "28159", by },
  });
});

test("an unknown channel is not found", () => {
  expect(
    refusal(() => decideDeleteChannel({ head: 9, existing: null, contents: empty }, "28159", { by, now: 0 })),
  ).toEqual({ code: "channel_not_found", message: "Couldn't find channel 28159." });
});

test("a channel with a live message or a channel below it stays", () => {
  const live = { live: 2, children: false };
  expect(refusal(() => decideDeleteChannel({ head: 9, existing, contents: live }, "28159", { by, now: 0 }))).toEqual({
    code: "channel_not_empty",
    message: "28159 still has 2 messages that are not deleted",
  });
  const one = { live: 1, children: false };
  expect(
    refusal(() => decideDeleteChannel({ head: 9, existing, contents: one }, "28159", { by, now: 0 })).message,
  ).toBe("28159 still has 1 message that is not deleted");
  const parent = { live: 0, children: true };
  expect(refusal(() => decideDeleteChannel({ head: 9, existing, contents: parent }, "28159", { by, now: 0 }))).toEqual({
    code: "channel_not_empty",
    message: "28159 has channels below it",
  });
});
