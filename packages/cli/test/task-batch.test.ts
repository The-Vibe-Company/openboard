import { expect, test } from "bun:test";
import { runCli } from "../src/main.ts";

const env = { BOARD_URL: "https://board.example/api/acme/main" };
const args = ["tasks", "create", "dev", "--file", "-", "--idempotency-key", "plan", "--json"];

const missingBatch = () => Response.json({ error: { code: "batch_not_found", message: "Missing" } }, { status: 404 });

function batchReader(respond: (id: string) => Response | undefined) {
  const calls: string[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const read = (id: string) =>
    runCli(["tasks", "batch", id, "--json"], env, {
      output: { out: (line) => out.push(line), err: (line) => err.push(line) },
      async fetch(request) {
        const path = new URL(request.url).pathname;
        expect(request.method).toBe("GET");
        expect(path).toStartWith("/api/acme/main/tasks/batch/");
        const key = decodeURIComponent(path.slice("/api/acme/main/tasks/batch/".length));
        calls.push(key);
        if (key.length > 200) {
          return Response.json({ error: { code: "invalid_request", message: "ID too long" } }, { status: 400 });
        }
        return respond(key) ?? missingBatch();
      },
    });
  return { read, calls, out, err };
}

test("reads all saved chunks in order using offsets based on the returned task counts", async () => {
  const tasks = Array.from({ length: 6 }, (_, index) => ({ id: String(index + 1) }));
  const chunks = new Map([
    ["plan/0", tasks.slice(0, 2)],
    ["plan/2", tasks.slice(2, 4)],
    ["plan/4", tasks.slice(4, 5)],
    ["plan/5", tasks.slice(5)],
  ]);
  const reader = batchReader((id) => (chunks.has(id) ? Response.json({ tasks: chunks.get(id) }) : undefined));
  expect(await reader.read("plan")).toBe(0);
  expect(reader.calls).toEqual(["plan", "plan/0", "plan/2", "plan/4", "plan/5", "plan/6"]);
  expect(JSON.parse(reader.out[0] ?? "")).toEqual({ tasks });
});

test("an existing atomic batch takes precedence over offset chunks", async () => {
  const result = { tasks: [{ id: "1" }] };
  const reader = batchReader((id) => (id === "plan" ? Response.json(result) : undefined));
  expect(await reader.read("plan")).toBe(0);
  expect(reader.calls).toEqual(["plan"]);
  expect(JSON.parse(reader.out[0] ?? "")).toEqual(result);
});

test.each([199, 200])("a missing %i-character legacy key returns batch_not_found", async (length) => {
  const id = "k".repeat(length);
  const reader = batchReader(() => undefined);
  expect(await reader.read(id)).toBe(1);
  expect(reader.calls).toEqual([id, id]);
  expect(JSON.parse(reader.err[0] ?? "")).toMatchObject({ status: 404, reason: "batch_not_found" });
});

test("reads a valid Unicode chunk key and stops once the next offset would exceed the ID limit", async () => {
  const id = "𐐀".repeat(99);
  const result = { tasks: Array.from({ length: 10 }, (_, index) => ({ id: String(index + 1) })) };
  const reader = batchReader((key) => (key === `${id}/0` ? Response.json(result) : undefined));
  expect(await reader.read(id)).toBe(0);
  expect(reader.calls).toEqual([id, `${id}/0`]);
  expect(JSON.parse(reader.out[0] ?? "")).toEqual(result);
});

test("stops on an empty chunk", async () => {
  const tasks = [{ id: "1" }];
  const reader = batchReader((id) => {
    if (id === "plan/0") return Response.json({ tasks });
    if (id === "plan/1") return Response.json({ tasks: [] });
  });
  expect(await reader.read("plan")).toBe(0);
  expect(reader.calls).toEqual(["plan", "plan/0", "plan/1"]);
  expect(JSON.parse(reader.out[0] ?? "")).toEqual({ tasks });
});

test("a later chunk error fails the read without printing a partial batch", async () => {
  const reader = batchReader((id) => {
    if (id === "plan/0") return Response.json({ tasks: [{ id: "1" }] });
    if (id === "plan/1") {
      return Response.json({ error: { code: "forbidden", message: "Forbidden" } }, { status: 403 });
    }
  });
  expect(await reader.read("plan")).toBe(1);
  expect(reader.out).toEqual([]);
  expect(JSON.parse(reader.err[0] ?? "")).toMatchObject({ status: 403, reason: "forbidden" });
});

test.each([
  ["plan/0", {}],
  ["plan/1", { tasks: "invalid" }],
  ["plan/1", { tasks: [null] }],
])("rejects a malformed chunk response at %s", async (key, payload) => {
  const reader = batchReader((id) => {
    if (id === key) return Response.json(payload);
    if (id === "plan/0") return Response.json({ tasks: [{ id: "1" }] });
  });
  expect(await reader.read("plan")).toBe(1);
  expect(reader.out).toEqual([]);
  expect(JSON.parse(reader.err[0] ?? "")).toMatchObject({
    reason: "remote_error",
    message: "the board returned an invalid batch result",
  });
});

test("a board that endlessly returns chunks hits the read ceiling", async () => {
  const reader = batchReader((id) => (id === "plan" ? undefined : Response.json({ tasks: [{ id: "1" }] })));
  expect(await reader.read("plan")).toBe(1);
  expect(reader.calls).toHaveLength(10_002);
  expect(reader.out).toEqual([]);
  expect(JSON.parse(reader.err[0] ?? "")).toMatchObject({ reason: "remote_error" });
});

test("batch plans can exceed the single-message input cap", async () => {
  const tasks = [{ text: "task" }];
  expect(
    await runCli(args, env, {
      readStdin: () => " ".repeat(64 * 1024) + JSON.stringify(tasks),
      output: {
        out() {},
        err(message) {
          throw new Error(message);
        },
      },
      async fetch(request) {
        if (request.method === "GET") return missingBatch();
        expect(await request.json()).toMatchObject({ id: "plan/0", tasks });
        return Response.json({ tasks: [{ id: "1" }] });
      },
    }),
  ).toBe(0);
});

test("tasks create --file --no-sync defaults omitted values and keeps explicit overrides", async () => {
  const tasks = [{ text: "default" }, { text: "opt in to sync", noSync: false }, { text: "no sync", noSync: true }];
  expect(
    await runCli([...args, "--no-sync"], env, {
      readStdin: () => JSON.stringify(tasks),
      output: {
        out() {},
        err(message) {
          throw new Error(message);
        },
      },
      async fetch(request) {
        if (request.method === "GET") return missingBatch();
        expect(await request.json()).toMatchObject({
          channel: "dev",
          tasks: [{ text: "default", noSync: true }, tasks[1], tasks[2]],
        });
        return Response.json({ tasks: [{ id: "1" }, { id: "2" }, { id: "3" }] });
      },
    }),
  ).toBe(0);
});

test("tasks create help lists --no-sync on the batch usage line", async () => {
  const lines: string[] = [];
  const output = { out: (line: string) => lines.push(line), err: () => {} };
  expect(await runCli(["tasks", "create", "--help"], env, { output })).toBe(0);
  expect(lines.join("\n")).toContain("ob tasks create <channel> --file <path|-> [--idempotency-key <id>] [--no-sync]");
});

test("batch resumes after a change in the batch limit and resolves saved prerequisites", async () => {
  const tasks = [
    { key: "last", text: "last", needs: "task-49" },
    ...Array.from({ length: 100 }, (_, at) => ({ key: `task-${at}`, text: `Task ${at}` })),
  ];
  const errors: string[] = [];
  const output: string[] = [];
  const keys: string[] = [];
  const landed = new Map<string, Response>();
  let fail = true;
  const run = () =>
    runCli(args, env, {
      readStdin: () => JSON.stringify(tasks),
      output: { err: (s) => errors.push(s), out: (s) => output.push(s) },
      async fetch(req) {
        const url = new URL(req.url);
        if (req.method === "GET") {
          const saved = landed.get(decodeURIComponent(url.pathname.split("/").at(-1) ?? ""));
          return saved?.clone() ?? missingBatch();
        }
        const { id, tasks, request } = await req.json();
        expect(request).toMatch(/^[a-f0-9]{64}$/);
        keys.push(id);
        if (tasks.length > 50 && fail)
          return Response.json({ error: { code: "batch_too_large", message: "Too many" } }, { status: 400 });
        const loseReply = id === "plan/50" && fail;
        if (loseReply) fail = false;
        const from = Number(id.split("/")[1]);
        if (id === "plan/100") expect(tasks).toEqual([{ key: "last", text: "last", needs: ["50"] }]);
        const response = Response.json({
          tasks: tasks.map((task: object, i: number) => ({ ...task, id: String(from + i + 1) })),
        });
        landed.set(id, response);
        return loseReply
          ? new Response(new ReadableStream({ start: (sink) => sink.error(new TypeError("disconnected")) }))
          : response.clone();
      },
    });
  expect(await run()).toBe(1);
  expect(output).toHaveLength(0);
  expect(errors.join("\n")).toContain("Confirmed 50 of 101");
  expect(errors.join("\n")).toContain("--idempotency-key plan");
  expect(await run()).toBe(0);
  expect(keys).toEqual(["plan/0", "plan/0", "plan/50", "plan/100"]);
  expect(JSON.parse(output[0] ?? "").tasks).toHaveLength(101);
});

test.each([
  [" ".repeat(10 * 1024 * 1024 + 1), "stdin exceeds the 10485760-byte limit"],
  ["```json\n[]\n```", "Remove Markdown fences"],
  ['[{"tex":"typo"}]', "Did you mean text?"],
  ['[{"key":"a","text":"cycle","needs":"a"}]', "dependency cycle"],
  ['[{"text":"invalid","needs":"01"}]', "invalid task ID"],
])("invalid plans are rejected before writes", async (source, hint) => {
  const errors: string[] = [];
  expect(
    await runCli(
      args.filter((arg) => arg !== "--json"),
      env,
      {
        readStdin: () => source,
        output: { out: () => {}, err: (s) => errors.push(s) },
        fetch: async () => {
          throw new Error("unexpected request");
        },
      },
    ),
  ).toBe(2);
  expect(errors.join("\n")).toContain(hint);
});
