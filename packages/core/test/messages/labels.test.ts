import { expect, test } from "bun:test";
import { BoardError } from "@openboard/contract";
import { AUTHOR_LABEL_PREFIX, decideLabels, isAuthorLabel, messages } from "@openboard/core";
import { checkLabels } from "../../src/messages/labels.ts";

function refusal(labels: Record<string, string>): string | null {
  try {
    checkLabels(labels);
    return null;
  } catch (error) {
    if (error instanceof BoardError) return error.code;
    throw error;
  }
}

test.each([
  ["a plain key and value", { status: "open" }],
  ["keys with digits, dots, underscores and dashes", { "ci.run_2-x": "a", "9lives": "b" }],
  ["a 64-character key and a 256-character value", { ["k".repeat(64)]: "v".repeat(256) }],
  ["an empty value", { status: "" }],
  ["a value with spaces and non-ASCII text", { note: "déployé à 9h 🚀" }],
  ["an author-only key under board.author.", { "board.author.wake": "none", "board.author.a.b": "1" }],
])("takes %s", (_, labels) => {
  expect(refusal(labels)).toBeNull();
});

test("AUTHOR_LABEL_PREFIX and isAuthorLabel recognize only keys under board.author.", () => {
  expect(AUTHOR_LABEL_PREFIX).toBe("board.author.");
  expect(isAuthorLabel("board.author.wake")).toBe(true);
  expect(isAuthorLabel("board.author.")).toBe(true);
  expect(isAuthorLabel("board.author")).toBe(false);
  expect(isAuthorLabel("board.task")).toBe(false);
  expect(isAuthorLabel("status")).toBe(false);
});

test.each([
  ["a key under board.", { "board.task": "open" }, "reserved_label"],
  ["board.conformance", { "board.conformance": "1" }, "reserved_label"],
  ["board.own", { "board.own": "1" }, "reserved_label"],
  ["board.run", { "board.run": "failed" }, "reserved_label"],
  ["board.author without a trailing dot", { "board.author": "none" }, "reserved_label"],
  ["the key constructor", { constructor: "x" }, "invalid_request"],
  ["the key prototype", { prototype: "x" }, "invalid_request"],
  ["an uppercase key", { Status: "open" }, "invalid_request"],
  ["a key starting with a dot", { ".status": "open" }, "invalid_request"],
  ["an empty key", { "": "open" }, "invalid_request"],
  ["a 65-character key", { ["k".repeat(65)]: "open" }, "invalid_request"],
  ["a 257-character value", { status: "v".repeat(257) }, "invalid_request"],
  ["a newline in a value", { status: "a\nb" }, "invalid_request"],
  ["a NUL in a value", { status: "a\0b" }, "invalid_request"],
  ["a lone surrogate in a value", { status: "a\uD800" }, "invalid_request"],
])("refuses %s", (_, labels, code) => {
  expect(refusal(labels)).toBe(code);
});

const by = { actor: "ob:user:local-dev", principal: "ob:user:local-dev", profile: null };
const now = 1_700_000_000_000;
const target = messages.decidePost(
  { head: 0 },
  { channel: "dev", text: "hi", labels: { a: "1" } },
  { by, now },
).message;

test("a label write merges its labels into the message's and raises the version to its event", () => {
  const [event] = decideLabels({ head: 4, target }, { id: "1", set: { status: "done", a: "2" } }, { by, now });
  expect(event).toMatchObject({ id: 5, type: "labels.changed", message: 1, thread: 1, channel: "dev" });
  expect(event?.type === "labels.changed" && event.payload).toMatchObject({
    id: "1",
    thread: "1",
    set: { status: "done", a: "2" },
    unset: [],
    view: { labels: { a: "2", status: "done" }, version: 5, revision: target.revision },
  });
  expect(target.labels).toEqual({ a: "1" });
});

test("a label write removes each unset key after setting, so a key in both ends up removed", () => {
  const labeled = { ...target, labels: { a: "1", status: "open" } };
  const change = { id: "1", set: { status: "done", b: "2" }, unset: ["status", "a", "status"] };
  const [event] = decideLabels({ head: 4, target: labeled }, change, { by, now });
  expect(event?.type === "labels.changed" && event.payload).toMatchObject({
    set: { status: "done", b: "2" },
    unset: ["status", "a"],
    view: { labels: { b: "2" }, version: 5 },
  });
});

test("unsetting a key the message lacks still appends its event and keeps the other labels", () => {
  const [event] = decideLabels({ head: 2, target }, { id: "1", unset: ["status"] }, { by, now });
  expect(event?.type === "labels.changed" && event.payload.view).toMatchObject({ labels: { a: "1" }, version: 3 });
});

test("a label write that changes no value still appends its event", () => {
  expect(decideLabels({ head: 2, target }, { id: "1", set: { a: "1" } }, { by, now })).toHaveLength(1);
});

test("an unseen writer is recorded with actor.seen before its label write", () => {
  const author = { kind: "person", handle: "dev", name: "Dev", avatar: null } as const;
  const events = decideLabels({ head: 2, target, actor: null }, { id: "1", set: { a: "2" } }, { by, author, now });
  expect(events.map((event) => [event.type, event.id])).toEqual([
    ["actor.seen", 3],
    ["labels.changed", 4],
  ]);
});

test.each([
  ["a missing message", null, { a: "2" }, "message_not_found"],
  ["a deleted message", { ...target, deleted: true }, { a: "2" }, "message_deleted"],
  ["a label under board.", target, { "board.task": "open" }, "reserved_label"],
  ["a malformed key", target, { A: "x" }, "invalid_request"],
])("refuses %s", (_, message, set, code) => {
  expect(() => decideLabels({ head: 2, target: message }, { id: "1", set }, { by, now })).toThrow(
    expect.objectContaining({ code }),
  );
});

test.each([
  ["nothing to set or unset", { id: "1", set: {}, unset: [] }, "invalid_request"],
  ["unsetting a label under board.", { id: "1", unset: ["board.task"] }, "reserved_label"],
  ["unsetting a malformed key", { id: "1", unset: ["Status"] }, "invalid_request"],
])("refuses %s", (_, change, code) => {
  expect(() => decideLabels({ head: 2, target }, change, { by, now })).toThrow(expect.objectContaining({ code }));
});

test("a conditional write checks the current value before applying any mutation", () => {
  const change = { id: "1", set: { a: "2" }, if: { a: "2" } };
  expect(() => decideLabels({ head: 2, target }, change, { by, now })).toThrow(
    expect.objectContaining({ code: "label_conflict", message: "a isn't 2" }),
  );
});

test("an empty label value does not satisfy a condition requiring absence", () => {
  const empty = { ...target, labels: { a: "" } };
  const change = { id: "1", set: { a: "2" }, if: { a: null } };
  expect(() => decideLabels({ head: 2, target: empty }, change, { by, now })).toThrow(
    expect.objectContaining({ code: "label_conflict", message: "a is set" }),
  );
});

test("a condition can match a stored multiline value", () => {
  const stored = { ...target, labels: { a: "one\ntwo" } };
  const change = { id: "1", if: { a: "one\ntwo" }, unset: ["a"] };
  expect(decideLabels({ head: 2, target: stored }, change, { by, now })).toHaveLength(1);
});

const principal = { actor: "ob:conn:cn_1", principal: "ob:conn:cn_1", profile: null };
const fixer1 = { actor: "ob:conn:cn_1+fixer-1", principal: "ob:conn:cn_1", profile: "fixer-1" };
const fixer2 = { actor: "ob:conn:cn_1+fixer-2", principal: "ob:conn:cn_1", profile: "fixer-2" };
const other = { actor: "ob:conn:cn_2", principal: "ob:conn:cn_2", profile: null };
const authoredByProfile = messages.decidePost(
  { head: 0 },
  { channel: "dev", text: "hi", labels: { "board.author.wake": "none", status: "open" } },
  { by: fixer1, now },
).message;
const authoredByPrincipal = messages.decidePost(
  { head: 0 },
  { channel: "dev", text: "hi", labels: { "board.author.wake": "none" } },
  { by: principal, now },
).message;

test.each([
  ["the author profile itself", authoredByProfile, fixer1],
  ["the unprofiled principal of an author profile", authoredByProfile, principal],
  ["the unprofiled principal itself", authoredByPrincipal, principal],
])("allows %s to set and unset board.author.* labels", (_, message, caller) => {
  const [setEvent] = decideLabels(
    { head: 2, target: message },
    { id: "1", set: { "board.author.wake": "all", "board.author.mode": "strict" } },
    { by: caller, now },
  );
  expect(setEvent?.type === "labels.changed" && setEvent.payload.view.labels).toMatchObject({
    "board.author.wake": "all",
    "board.author.mode": "strict",
  });
  const [unsetEvent] = decideLabels(
    { head: 3, target: message },
    { id: "1", unset: ["board.author.wake"] },
    { by: caller, now },
  );
  expect(unsetEvent?.type === "labels.changed" && unsetEvent.payload.view.labels).not.toHaveProperty(
    "board.author.wake",
  );
});

test.each([
  ["another principal setting", authoredByProfile, other, { id: "1", set: { "board.author.wake": "all" } }],
  ["another principal unsetting", authoredByProfile, other, { id: "1", unset: ["board.author.wake"] }],
  [
    "another profile of the same principal",
    authoredByProfile,
    fixer2,
    { id: "1", set: { "board.author.wake": "all" } },
  ],
  [
    "a profile on its principal's own message",
    authoredByPrincipal,
    fixer1,
    { id: "1", set: { "board.author.wake": "all" } },
  ],
  [
    "a non-author mixing ordinary and board.author.* labels",
    authoredByProfile,
    other,
    { id: "1", set: { status: "done", "board.author.wake": "all" } },
  ],
  [
    "a non-author setting ordinary while unsetting board.author.*",
    authoredByProfile,
    fixer2,
    { id: "1", set: { status: "done" }, unset: ["board.author.wake"] },
  ],
])("refuses %s with 403 forbidden without mutating target", (_, message, caller, change) => {
  const before = { ...message.labels };
  expect(() => decideLabels({ head: 2, target: message }, change, { by: caller, now })).toThrow(
    expect.objectContaining({
      code: "forbidden",
      status: 403,
      message: "only the author can change a message's labels under board.author.",
    }),
  );
  expect(message.labels).toEqual(before);
});

test("non-authors can still change ordinary labels and condition on board.author.*", () => {
  const [event] = decideLabels(
    { head: 2, target: authoredByProfile },
    { id: "1", set: { status: "done" }, if: { "board.author.wake": "none" } },
    { by: other, now },
  );
  expect(event?.type === "labels.changed" && event.payload.view.labels).toEqual({
    "board.author.wake": "none",
    status: "done",
  });
});

test("board.author.* ownership check runs after message_not_found and before message_deleted and label_conflict", () => {
  expect(() =>
    decideLabels({ head: 2, target: null }, { id: "1", set: { "board.author.wake": "all" } }, { by: other, now }),
  ).toThrow(expect.objectContaining({ code: "message_not_found" }));

  const deleted = { ...authoredByProfile, deleted: true };
  expect(() =>
    decideLabels({ head: 2, target: deleted }, { id: "1", set: { "board.author.wake": "all" } }, { by: other, now }),
  ).toThrow(expect.objectContaining({ code: "forbidden", status: 403 }));

  expect(() =>
    decideLabels(
      { head: 2, target: authoredByProfile },
      { id: "1", set: { "board.author.wake": "all" }, if: { status: "mismatch" } },
      { by: other, now },
    ),
  ).toThrow(expect.objectContaining({ code: "forbidden", status: 403 }));

  expect(() =>
    decideLabels(
      { head: 2, target: authoredByProfile },
      { id: "1", set: { "board.author.wake": "all", "board.run": "failed" } },
      { by: other, now },
    ),
  ).toThrow(expect.objectContaining({ code: "reserved_label", status: 400 }));
});
