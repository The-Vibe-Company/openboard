import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../src/main.ts";

const env = { BOARD_URL: "https://board.example/api/acme/main" };

test.each([
  [["reply", "2"], "/messages", ["--label", "status=open"]],
  [["schedule", "dev"], "/schedules", ["--in", "5m"]],
] as const)("%j accepts text from stdin, a file, or a schema block", async (command, route, flags) => {
  const temp = mkdtempSync(join(tmpdir(), "ob-write-"));
  const file = join(temp, "text");
  const bodies: Record<string, unknown>[] = [];
  const text = '{"ok": true}\n';
  const options = {
    readStdin: () => text,
    output: { out: () => {}, err: () => {} },
    fetch: async (req: Request) => {
      expect(new URL(req.url).pathname).toBe(`/api/acme/main${route}`);
      bodies.push(await req.json());
      return Response.json({ ok: true, schedule: { id: "s1" }, task: { id: "3" }, message: { id: "3" } });
    },
  };
  const run = (...args: string[]) => runCli([...command, ...args, ...flags, "--json"], env, options);
  try {
    writeFileSync(file, text);
    expect(await run("-")).toBe(0);
    expect(await run("--file", "-", "--schema", "sandbox@1")).toBe(0);
    expect(await run("--file", file)).toBe(0);
    expect(await run("unquoted", "words")).toBe(2);
    expect(await run("text", "--file", file)).toBe(2);
    expect(bodies.map((body) => body.text)).toEqual([
      command[0] === "schedule" ? text.trimEnd() : text,
      ["```json#sandbox@1", text.trim(), "```"].join("\n"),
      text,
    ]);
    if (command[0] === "reply") expect(bodies[0]?.labels).toEqual({ status: "open" });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
