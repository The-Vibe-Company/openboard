import { expect, test } from "bun:test";
import { runCli } from "../src/main.ts";

const env = { BOARD_URL: "http://127.0.0.1:8787/api/local/main" };
const actor = { id: "actor-1", name: "Ada\u001b[2J", handle: "ada" };
const mentions = [
  { written: "@ada", actor, candidates: [] },
  { written: "@gone", actor: null, candidates: [] },
  { written: "@bot", actor: null, candidates: [{ id: "actor-2", handle: "dev/bot", name: "Dev Bot" }, actor] },
];
const message = { id: "7", text: "Hello @[actor-1], @gone and @bot", mentions };

test.each([
  { argv: ["post", "dev", "Hi"], answer: { message, mentions }, stdout: "7" },
  { argv: ["reply", "1", "Hi"], answer: { message, mentions }, stdout: "7" },
  { argv: ["edit", "7", "Hi"], answer: { ok: true, mentions }, stdout: undefined },
  { argv: ["tasks", "create", "dev", "Hi"], answer: { task: message }, stdout: "7" },
])("ob $argv reports mention outcomes on stderr and preserves its JSON result", async ({ argv, answer, stdout }) => {
  const out: string[] = [];
  const err: string[] = [];
  const options = {
    fetch: async () => Response.json(answer),
    output: { out: (line: string) => out.push(line), err: (line: string) => err.push(line) },
  };
  expect(await runCli(argv, env, options)).toBe(0);
  expect(out).toEqual([stdout ?? JSON.stringify(answer, null, 2)]);
  expect(err).toEqual([
    "mentioned Ada\\u{1b}[2J (@ada)",
    "warning: unresolved mention @gone",
    "warning: ambiguous mention @bot; use an actor ID: @dev/bot (@[actor-2]) or @ada (@[actor-1])",
  ]);
  out.length = 0;
  err.length = 0;
  expect(await runCli([...argv, "--json"], env, options)).toBe(0);
  expect(out).toEqual([JSON.stringify(answer, null, 2)]);
  expect(err).toEqual([]);
});
