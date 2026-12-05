import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { Misuse } from "../src/commands/index.ts";
import { readText, writeText } from "../src/commands/input/write.ts";
import { runCli } from "../src/main.ts";

const env = { BOARD_URL: "https://board.example/api/acme/main" };

test.each([
  [["post", "dev"], "/messages", []],
  [["edit", "2"], "/messages/2/edit", []],
  [["tasks", "create", "dev"], "/tasks", []],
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
    expect(await run("--file", file, ...(route === "/tasks" ? ["--single"] : []))).toBe(0);
    expect(await run("unquoted", "words")).toBe(2);
    expect(await run("text", "--file", file)).toBe(2);
    expect(bodies.map((body) => body.text)).toEqual([text, ["```json#sandbox@1", text.trim(), "```"].join("\n"), text]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("the file cap counts bytes and accepts exactly the limit", () => {
  const temp = mkdtempSync(join(tmpdir(), "ob-write-"));
  const file = join(temp, "text");
  try {
    const text = "é".repeat(32 * 1024);
    writeFileSync(file, text);
    expect(readText(file, undefined, 65536)).toBe(text);
    writeFileSync(file, `${text}a`);
    expect(() => readText(file, undefined, 65536)).toThrow(new Misuse("the text file exceeds the 65536-byte limit"));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("the injected stdin cap counts UTF-8 bytes", () => {
  const text = "é".repeat(32 * 1024);
  expect(readText("-", () => text, 65536)).toBe(text);
  expect(() => writeText("-", undefined, undefined, () => `${text}a`)).toThrow(
    "stdin exceeds the 65536-byte limit. Use --attach <file>",
  );
});

function runRead(path: string, input: string, maxBytes: number) {
  const writeModule = new URL("../src/commands/input/write.ts", import.meta.url).href;
  const commandModule = new URL("../src/commands/index.ts", import.meta.url).href;
  const script = `
    import { readText } from ${JSON.stringify(writeModule)};
    import { Misuse } from ${JSON.stringify(commandModule)};
    try {
      process.stdout.write(readText(${JSON.stringify(path)}, undefined, ${maxBytes}));
    } catch (error) {
      if (!(error instanceof Misuse)) throw error;
      process.stderr.write(error.message);
      process.exitCode = 2;
    }
  `;
  const result = spawnSync(process.execPath, ["-e", script], { input, encoding: "utf8", timeout: 1000 });
  if (result.error) throw result.error;
  return result;
}

test("bounded stdin reads preserve UTF-8 characters split across chunks", () => {
  const text = `${"a".repeat(65535)}é`;
  const result = runRead("-", text, 65537);
  expect(result.status).toBe(0);
  expect(result.stdout).toBe(text);
});

test("bounded stdin reads reject input one byte over the cap", () => {
  const result = runRead("-", "a".repeat(65537), 65536);
  expect(result.status).toBe(2);
  expect(result.stdout).toBe("");
  expect(result.stderr).toBe("stdin exceeds the 65536-byte limit");
});

test("a directory is rejected as a non-regular file", () => {
  const temp = mkdtempSync(join(tmpdir(), "ob-write-"));
  try {
    expect(() => readText(temp, undefined, 64)).toThrow(new Misuse("the text file must be a regular file"));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test("a FIFO with no writer is rejected without blocking", () => {
  const temp = mkdtempSync(join(tmpdir(), "ob-write-"));
  const fifo = join(temp, "fifo");
  try {
    expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
    const result = runRead(fifo, "", 64);
    expect(result.status).toBe(2);
    expect(result.stderr).toBe("the text file must be a regular file");
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});

test.each([
  [["post", "dev", "-", "--attach", "details.txt"]],
  [["edit", "2", "-"]],
  [["reply", "2", "--file", "-", "--attach", "details.txt"]],
  [["schedule", "dev", "-", "--in", "5m", "--attach", "details.txt"]],
  [["tasks", "create", "dev", "--file", "-", "--single", "--attach", "details.txt"]],
])("%j rejects oversized text before any upload or write", async (args) => {
  const lines: string[] = [];
  const fetch = async () => {
    throw new Error("oversized text should not reach the board");
  };
  const code = await runCli(args, env, {
    fetch,
    output: { out: () => {}, err: (line) => lines.push(line) },
    readStdin: () => "x".repeat(10001),
  });
  expect(code).toBe(2);
  expect(lines[0]).toContain("text is 10001 characters. The limit is 10000 characters.");
  expect(lines[0]).toContain("--attach <file> (up to 4 MB)");
  expect(lines[0]).toContain("split the text into replies");
});

test("the character limit counts the schema fence in the final message", () => {
  const schema = "sandbox@1";
  const fence = `\`\`\`json#${schema}\n\n\`\`\``;
  const value = "x".repeat(10000 - fence.length - 2);
  expect(writeText(JSON.stringify(value), undefined, schema)).toHaveLength(10000);
  expect(() => writeText(JSON.stringify(`${value}x`), undefined, schema)).toThrow("text is 10001 characters");
});
