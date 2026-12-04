import { expect, test } from "bun:test";
import { runCli } from "../src/main.ts";

const env = { BOARD_URL: "https://board.example/api/acme/main" };
const args = ["tasks", "create", "dev", "--file", "-", "--idempotency-key", "plan", "--json"];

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
          return (
            saved?.clone() ?? Response.json({ error: { code: "batch_not_found", message: "Missing" } }, { status: 404 })
          );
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
