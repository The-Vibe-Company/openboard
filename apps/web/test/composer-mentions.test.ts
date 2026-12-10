import { describe, expect, test } from "bun:test";
import { MESSAGE_TEXT_MAX } from "@openboard/contract";
import type { TaskActor } from "../src/api/tasks.ts";
import * as M from "../src/components/composer-mentions.ts";

const mk = (id: string, handle: string, name: string, kind: TaskActor["kind"] = "person"): TaskActor => ({
  id,
  handle,
  name,
  kind,
  avatar: null,
});

describe("composer mentions", () => {
  test("findMentionTrigger detects valid triggers and skips emails, ranges, mid-word carets, and code", () => {
    const ok: [string, number, M.MentionTrigger][] = [
      ["@", 1, { start: 0, end: 1, query: "" }],
      ["hi @jul/cl", 10, { start: 3, end: 10, query: "jul/cl" }],
      ["(@ada)", 5, { start: 1, end: 5, query: "ada" }],
      ["`code` @ada", 11, { start: 7, end: 11, query: "ada" }],
      ["```\nx\n```\n@ada", 14, { start: 10, end: 14, query: "ada" }],
    ];
    for (const [text, pos, want] of ok) expect(M.findMentionTrigger(text, pos)).toEqual(want);
    const bad: [string, number, number?][] = [
      ["a@b", 3],
      ["a.b@c", 5],
      ["a_b@c", 5],
      ["a-b@c", 5],
      ["@@ada", 5],
      ["@ada", 2],
      ["@ada", 1, 4],
      ["`@ada", 5],
      ["``a ` @b", 8],
      ["```\n@ada", 8],
    ];
    for (const [text, start, end] of bad) expect(M.findMentionTrigger(text, start, end)).toBeNull();
  });

  test("rankMentionActors excludes untypable handles, ranks 3 > 2 > 1 > 0, and tie-breaks cleanly", () => {
    const actors = [
      mk("id-empty", "", "No Handle"),
      mk("id-space", "bad handle", "Spaces"),
      mk("id-2", "claire", "Claire"),
      mk("id-1", "claire", "Claire Duplicate"),
      mk("id-seg", "julian/claude", "Julian Bot", "agent"),
      mk("id-word", "grace", "Grace Clark"),
      mk("id-sub", "uncle", "Uncle Sam"),
      mk("id-miss", "ada", "Ada Lovelace"),
    ];
    expect([M.isTypableHandle("julian/claude"), M.isTypableHandle("bad handle")]).toEqual([true, false]);
    expect(actors.slice(2).map((a) => M.mentionRank(a, "cl"))).toEqual([3, 3, 2, 2, 1, 0]);
    expect(M.rankMentionActors(actors, "cl").map((a) => a.id)).toEqual(["id-1", "id-2", "id-word", "id-seg", "id-sub"]);
    expect(M.rankMentionActors(actors, "", 3).map((a) => a.handle)).toEqual(["ada", "claire", "claire"]);
  });

  test("applyMentionSelection and rewritePickedMentions handle spaces, code spans, and max length", () => {
    const trig = { start: 3, end: 6, query: "ad" };
    expect(M.applyMentionSelection("hi @ad", trig, "ada")).toEqual({ value: "hi @ada ", caret: 8 });
    expect(M.applyMentionSelection("hi @ad there", trig, "ada")).toEqual({ value: "hi @ada there", caret: 8 });
    const picked = new Map([
      ["ada", "ob:user:u_ada"],
      ["julian/claude", "ob:conn:cn_1+claude"],
    ]);
    const src = "Ping @Ada and @julian/claude, keep @grace, @ada/bot, `@ada`, @[other], and\n```\n@ada\n```";
    expect(M.rewritePickedMentions(src, picked)).toBe(
      "Ping @[ob:user:u_ada] and @[ob:conn:cn_1+claude], keep @grace, @ada/bot, `@ada`, @[other], and\n```\n@ada\n```",
    );
    const nearMax = `${"x".repeat(MESSAGE_TEXT_MAX - 4)}@ada`;
    expect(M.rewritePickedMentions(nearMax, picked)).toBe(nearMax);
  });
});
