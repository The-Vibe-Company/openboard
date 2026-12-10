import { expect, test } from "bun:test";
import { MESSAGE_TEXT_MAX } from "@openboard/contract";
import {
  mentionedHandles,
  redactActorMentions,
  referencesActor,
  safeMentionHandles,
  settleMentions,
} from "../../src/messages/mentions.ts";

const ada = { id: "ob:user:ada", handle: "ada", name: "Ada" };
const otherAda = { id: "ob:conn:ada", handle: "Ada", name: "Other Ada" };
const helper = { id: "ob:user:ada+helper", handle: "ada/helper", name: "Helper" };
const bob = { id: "ob:user:bob", handle: "bob", name: "Bob" };

test.each([
  ["cc @[external:T0123:U0456 and @ada", "cc @[external:T0123:U0456 and ", ada],
  ["@[(@bob", "@[(", bob],
] as const)("settles a bare handle in %s and leaves the unclosed opener intact", (text, prefix, actor) => {
  const handles = mentionedHandles(text);
  expect([...handles]).toEqual([actor.handle]);
  expect(settleMentions(text, handles, [actor])).toEqual({
    text: `${prefix}@[${actor.id}]`,
    mentions: [{ written: `@${actor.handle}`, actor, candidates: [] }],
  });
});

test("recognizes a closed actor after an unclosed opener and accepts brackets inside actor IDs", () => {
  const text = "@[external:T0123 @[external:T0123:U0456] @[outer(@bob]";
  expect(referencesActor(text, "external:T0123")).toBe(false);
  expect(referencesActor(text, "external:T0123:U0456")).toBe(true);
  expect(referencesActor(text, "outer(@bob")).toBe(true);
  expect(mentionedHandles(text).size).toBe(0);
  expect(redactActorMentions(text, "outer(@bob")).toBe("@[external:T0123 @… @[outer(@bob]");
  expect(referencesActor("@[outer[inner]", "outer[inner")).toBe(true);
});

test("scans a long run of unclosed actor openers across the core mention operations", () => {
  const prefix = "@[(".repeat(40_000);
  const actor = "external:T0123:U0456";
  const text = `${prefix} @[${actor}]`;
  const start = performance.now();
  const handles = mentionedHandles(text);
  expect(performance.now() - start).toBeLessThan(1_000);
  expect(handles.size).toBe(0);
  expect(referencesActor(text, actor)).toBe(true);
  expect(redactActorMentions(text, ada.id)).toBe(`${prefix} @…`);
  expect(settleMentions(text, handles, [ada])).toEqual({ text, mentions: [] });
  expect(performance.now() - start).toBeLessThan(1_000);
});

test("resolves case-insensitive handles once per spelling group and leaves code and explicit IDs alone", () => {
  const text = "To @Ada and @ada, @nobody. `@ada` ```\n@ada\n``` @[ob:user:ada] email@ada @ada/helper";
  expect(settleMentions(text, mentionedHandles(text), [ada, helper])).toEqual({
    text: "To @[ob:user:ada] and @[ob:user:ada], @nobody. `@ada` ```\n@ada\n``` @[ob:user:ada] email@ada @[ob:user:ada+helper]",
    mentions: [
      { written: "@Ada", actor: ada, candidates: [] },
      { written: "@nobody", actor: null, candidates: [] },
      { written: "@ada/helper", actor: helper, candidates: [] },
    ],
  });
});

test("reports ambiguous and qualified-only matches without guessing", () => {
  const text = "@ada and @helper";
  const handles = mentionedHandles(text);
  const actors = [ada, otherAda, helper];
  expect(settleMentions(text, handles, actors)).toEqual({
    text,
    mentions: [
      { written: "@ada", actor: null, candidates: [ada, otherAda] },
      { written: "@helper", actor: null, candidates: [helper] },
    ],
  });
  expect(settleMentions(text, handles, actors, new Set([otherAda.id])).text).toBe("@[ob:conn:ada] and @helper");
});

test("keeps the original text when rewriting would exceed the message limit", () => {
  const text = `@ada ${"x".repeat(MESSAGE_TEXT_MAX - 5)}`;
  expect(settleMentions(text, mentionedHandles(text), [ada])).toEqual({
    text,
    mentions: [{ written: "@ada", actor: null, candidates: [ada] }],
  });
});

test("does not resolve a shared handle after losing one candidate's visibility proof", () => {
  const text = "@ada and @ada/helper";
  const handles = safeMentionHandles(mentionedHandles(text), [ada, otherAda, helper], new Set([ada.id]));
  expect(settleMentions(text, handles, [otherAda, helper])).toEqual({
    text: "@ada and @[ob:user:ada+helper]",
    mentions: [
      { written: "@ada", actor: null, candidates: [] },
      { written: "@ada/helper", actor: helper, candidates: [] },
    ],
  });
});
