import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withClaimStorage } from "../src/claims.ts";
import { type CliOptions, runCli } from "../src/main.ts";

const ENV = { BOARD_URL: "http://127.0.0.1:8787/api/local/main" };

async function invoke(
  args: readonly string[],
  options: CliOptions = {},
  env: Record<string, string | undefined> = ENV,
) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(args, env, {
    ...options,
    output: { out: (line) => out.push(line), err: (line) => err.push(line) },
  });
  return { code, out, err };
}

const forbidFetch = async () => {
  throw new Error("no network request expected");
};

// ob tasks <thread-verb> hints (#1100)
test.each([
  [["tasks", "reply", "42", "on it"], "reply", ["ob", "reply", "42", "<text>"], "ob reply 42 <text>"],
  [["tasks", "reply", "#42", "on it"], "reply", ["ob", "reply", "42", "<text>"], "ob reply 42 <text>"],
  [["tasks", "reply"], "reply", ["ob", "reply", "<id>", "<text>"], "ob reply <id> <text>"],
  [["tasks", "comment", "42"], "reply", ["ob", "reply", "42", "<text>"], "ob reply 42 <text>"],
  [["tasks", "comment"], "reply", ["ob", "reply", "<id>", "<text>"], "ob reply <id> <text>"],
  [["tasks", "label", "42", "k=v"], "label", ["ob", "label", "42", "<k=v>..."], "ob label 42 <k=v>..."],
  [["tasks", "label", "#42", "k=v"], "label", ["ob", "label", "42", "<k=v>..."], "ob label 42 <k=v>..."],
  [["tasks", "read", "42"], "read", ["ob", "read", "42"], "ob read 42"],
  [["tasks", "edit", "42", "updated"], "edit", ["ob", "edit", "42", "<text>"], "ob edit 42 <text>"],
  [["tasks", "react", "42", "eyes"], "react", ["ob", "react", "42", "<emoji>"], "ob react 42 <emoji>"],
  [["tasks", "delete", "42"], "delete", ["ob", "delete", "42"], "ob delete 42"],
] as const)("ob %j exits 2 with direct %s command guidance in text and JSON", async (args, cmd, argv, textStep) => {
  const text = await invoke(args, { fetch: forbidFetch }, {});
  expect(text.code).toBe(2);
  expect(text.out).toEqual([]);
  expect(text.err).toEqual([
    `error: invalid_request: a task is a thread; ob ${cmd} works on it directly instead of ob tasks ${args[1]}`,
    `next: ${textStep}`,
    `next: ob help ${cmd}`,
  ]);

  const json = await invoke([...args, "--json"], { fetch: forbidFetch }, {});
  expect(json.code).toBe(2);
  expect(json.out).toEqual([]);
  expect(JSON.parse(json.err[0] ?? "")).toEqual({
    status: 400,
    reason: "invalid_request",
    message: `a task is a thread; ob ${cmd} works on it directly instead of ob tasks ${args[1]}`,
    next: [
      { kind: "run", argv },
      { kind: "run", argv: ["ob", "help", cmd] },
    ],
  });
});

test.each([
  [["tasks", "label"], "/tasks?channel=label"],
  [["tasks", "label", "--state", "all"], "/tasks?state=all&channel=label"],
  [["tasks", "label", "--label", "team=web"], "/tasks?label=team%3Dweb&channel=label"],
  [["tasks", "read", "--latest"], "/tasks?latest=true&channel=read"],
  [["tasks", "--", "reply"], "/tasks?channel=reply"],
] as const)("ob %j still lists tasks in that channel", async (args, expectedPath) => {
  const urls: string[] = [];
  const result = await invoke(args, {
    fetch: async (request) => {
      urls.push(request.url.slice(ENV.BOARD_URL.length));
      return Response.json({ tasks: [], cursor: "0" });
    },
  });
  expect(result.code).toBe(0);
  expect(urls).toEqual([expectedPath]);
});

test("bare # target falls back to <id> placeholder and shell-quotes arbitrary angle-bracket input", async () => {
  const bare = await invoke(["tasks", "read", "#"], { fetch: forbidFetch });
  expect(bare.code).toBe(2);
  expect(bare.err).toContain("next: ob read <id>");

  const quoted = await invoke(["tasks", "read", "<foo>"], { fetch: forbidFetch });
  expect(quoted.code).toBe(2);
  expect(quoted.err).toContain("next: ob read '<foo>'");
});

// ob tasks create <id> new-thread-only guidance (#1057)
test("refuses --label on existing thread with exact ob tasks create and ob label next steps", async () => {
  const args = ["tasks", "create", "42", "--label", "step=fix", "--label", "team=web"];
  const text = await invoke(args, { fetch: forbidFetch });
  expect(text.code).toBe(2);
  expect(text.err).toEqual([
    "error: invalid_request: --label requires a new task thread; #42 is an existing thread",
    "next: ob tasks create 42",
    "next: ob label 42 step=fix team=web",
  ]);

  const json = await invoke([...args, "--json"], { fetch: forbidFetch });
  expect(json.code).toBe(2);
  expect(JSON.parse(json.err[0] ?? "")).toEqual({
    status: 400,
    reason: "invalid_request",
    message: "--label requires a new task thread; #42 is an existing thread",
    next: [
      { kind: "run", argv: ["ob", "tasks", "create", "42"] },
      { kind: "run", argv: ["ob", "label", "42", "step=fix", "team=web"] },
    ],
  });
});

test("refuses extra text positional on existing thread without calling the API", async () => {
  const result = await invoke(["tasks", "create", "42", "extra text"], { fetch: forbidFetch });
  expect(result.code).toBe(2);
  expect(result.err).toEqual([
    "error: invalid_request: text requires a new task thread; #42 is an existing thread",
    "next: ob tasks create 42",
  ]);
});

test("names all refused flags together when multiple new-thread-only options are passed", async () => {
  const result = await invoke(["tasks", "create", "42", "--no-sync", "--idempotency-key", "k1"], {
    fetch: forbidFetch,
  });
  expect(result.code).toBe(2);
  expect(result.err).toEqual([
    "error: invalid_request: --no-sync, --idempotency-key require a new task thread; #42 is an existing thread",
    "next: ob tasks create 42",
  ]);
});

test("combines text, --label, --no-sync, --idempotency-key, and --attach in one refusal", async () => {
  const result = await invoke(
    [
      "tasks",
      "create",
      "#42",
      "hello",
      "--label",
      "note=two words",
      "--no-sync",
      "--idempotency-key",
      "k1",
      "--attach",
      "missing.log",
    ],
    { fetch: forbidFetch },
  );
  expect(result.code).toBe(2);
  expect(result.err).toEqual([
    "error: invalid_request: text, --label, --no-sync, --idempotency-key, --attach require a new task thread; #42 is an existing thread",
    "next: ob tasks create 42",
    "next: ob label 42 'note=two words'",
  ]);
});
test("drops next-step lines containing terminal control characters in text mode", async () => {
  const result = await invoke(["tasks", "create", "42", "--label", "k=\u001b[31mred"], { fetch: forbidFetch });
  expect(result.code).toBe(2);
  expect(result.err).toEqual([
    "error: invalid_request: --label requires a new task thread; #42 is an existing thread",
    "next: ob tasks create 42",
  ]);
});

// ob tasks <settle/hold/cancel> - reads note from stdin (#1066)
async function withSavedClaim(run: (home: string) => Promise<void>) {
  const home = mkdtempSync(join(tmpdir(), "ob-stdin-note-"));
  const key = { boardUrl: ENV.BOARD_URL, actor: "agent-a", id: "42" };
  const claim = { epoch: 3, token: "claim-secret-fixture", until: "2026-12-31T00:00:00.000Z" };
  try {
    await withClaimStorage(home, async () => ({ result: null, entry: { key, claim } }));
    await run(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test.each([
  ["complete", "result", "completed 42", "done\n", "done"],
  ["complete", "result", "completed 42", "line 1\nline 2\n", "line 1\nline 2"],
  ["complete", "result", "completed 42", "windows\r\n", "windows"],
  ["fail", "reason", "failed 42", "build failed\n", "build failed"],
  ["fail", "reason", "failed 42", "step 1\nstep 2\n", "step 1\nstep 2"],
  ["block", "reason", "blocked 42", "awaiting sign-off\n", "awaiting sign-off"],
  ["block", "reason", "blocked 42", "question 1\nquestion 2\n", "question 1\nquestion 2"],
  ["cancel", "reason", "canceled 42", "duplicate task\n", "duplicate task"],
  ["cancel", "reason", "canceled 42", "line A\nline B\n", "line A\nline B"],
] as const)("ob tasks %s 42 - reads %s from stdin (%j)", async (subcommand, field, expectedOut, stdin, expected) => {
  await withSavedClaim(async (home) => {
    const bodies: Record<string, unknown>[] = [];
    const result = await invoke(
      ["tasks", subcommand, "42", "-"],
      {
        readStdin: () => stdin,
        fetch: async (request) => {
          if (request.url.endsWith("/me")) return Response.json({ actor: "agent-a" });
          expect(request.url).toBe(`${ENV.BOARD_URL}/tasks/42/${subcommand}`);
          bodies.push(await request.json());
          return Response.json({ task: { id: "42" } });
        },
      },
      { ...ENV, HOME: home },
    );
    expect(result.code).toBe(0);
    expect(result.out).toEqual([expectedOut]);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.[field]).toBe(expected);
  });
});

test("accepts exactly 1000 characters plus a single trailing newline from stdin", async () => {
  const exact = "a".repeat(1000);
  const emoji = "🚀".repeat(1000);
  const bodies: Record<string, unknown>[] = [];
  for (const note of [exact, emoji]) {
    const result = await invoke(["tasks", "cancel", "42", "-"], {
      readStdin: () => `${note}\n`,
      fetch: async (request) => {
        bodies.push(await request.json());
        return Response.json({ task: { id: "42" } });
      },
    });
    expect(result.code).toBe(0);
  }
  expect(bodies).toEqual([{ reason: exact }, { reason: emoji }]);
});

test("omitting result on ob tasks complete does not read stdin", async () => {
  await withSavedClaim(async (home) => {
    const result = await invoke(
      ["tasks", "complete", "42"],
      {
        readStdin: () => {
          throw new Error("stdin should not be read");
        },
        fetch: async (request) => {
          if (request.url.endsWith("/me")) return Response.json({ actor: "agent-a" });
          expect(await request.json()).toEqual({ epoch: 3, token: "claim-secret-fixture" });
          return Response.json({ task: { id: "42" } });
        },
      },
      { ...ENV, HOME: home },
    );
    expect(result.code).toBe(0);
    expect(result.out).toEqual(["completed 42"]);
  });
});

test.each(["complete", "fail", "block", "cancel"] as const)(
  "ob tasks %s 42 - rejects empty, over-1000-char, and oversized stdin before calling the API",
  async (subcommand) => {
    const field = subcommand === "complete" ? "result" : "reason";

    for (const empty of ["", "\n", "   \n"]) {
      const res = await invoke(["tasks", subcommand, "42", "-"], { readStdin: () => empty, fetch: forbidFetch });
      expect(res.code).toBe(2);
      expect(res.err[0]).toStartWith(`error: invalid_request: ${field} must not be empty`);
    }

    const tooManyChars = await invoke(["tasks", subcommand, "42", "-"], {
      readStdin: () => `${"x".repeat(1001)}\n`,
      fetch: forbidFetch,
    });
    expect(tooManyChars.code).toBe(2);
    expect(tooManyChars.err[0]).toStartWith(
      `error: invalid_request: ${field} must be at most 1000 characters. Post longer details as a reply to the task`,
    );

    const tooManyBytes = await invoke(["tasks", subcommand, "42", "-"], {
      readStdin: () => "x".repeat(9000),
      fetch: forbidFetch,
    });
    expect(tooManyBytes.code).toBe(2);
    expect(tooManyBytes.err[0]).toStartWith(
      "error: invalid_request: stdin exceeds the 8192-byte limit. Post longer details as a reply to the task",
    );
  },
);

test.each(["complete", "fail", "block", "cancel"] as const)(
  "ob help tasks %s notes - reads from stdin",
  async (cmd) => {
    const result = await invoke(["help", "tasks", cmd], {}, {});
    expect(result.code).toBe(0);
    expect(result.out.join("\n")).toContain("- reads from stdin");
    expect(result.out.join("\n")).toContain(cmd === "complete" ? "[result|-]" : "<reason|->");
  },
);
