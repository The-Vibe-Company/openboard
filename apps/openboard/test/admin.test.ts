import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test.each([
  ["quota", "boards=20"],
  ["compress", null],
  ["offload", null],
  ["retention", "30"],
  ["delete", null],
  ["undelete", null],
])("admin %s without a reason exits 2 before opening the database", (command, assignment) => {
  const run = Bun.spawnSync(
    [
      process.execPath,
      join(import.meta.dir, "../src/main.ts"),
      "admin",
      command,
      "acme",
      ...(assignment ? [assignment] : []),
    ],
    { env: { OPENBOARD_DATABASE_URL: "postgres://127.0.0.1:1/openboard" } },
  );
  expect(run.exitCode).toBe(2);
  expect(run.stdout.toString()).toBe("");
  expect(run.stderr.toString()).toBe("error: invalid_request: --reason is required\n");
});

test("admin quota accepts a decimal stored byte limit above 2 GiB and rejects unsafe values", async () => {
  const dir = await mkdtemp(join(tmpdir(), "openboard-quota-"));
  const quota = (value: string) =>
    Bun.spawnSync(
      [
        process.execPath,
        join(import.meta.dir, "../src/main.ts"),
        "admin",
        "quota",
        "local",
        "storedBytes=" + value,
        "--reason",
        "test",
      ],
      { env: { OPENBOARD_DATA_DIR: dir } },
    );
  try {
    const run = quota("3000000000");
    expect(run.exitCode).toBe(0);
    expect(JSON.parse(run.stdout.toString())).toMatchObject({ org: "local", quotas: { storedBytes: 3_000_000_000 } });
    for (const invalid of ["-1", "1.5", "9007199254740992"]) expect(quota(invalid).exitCode).toBe(2);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("admin delete requires a hosted database", () => {
  const run = Bun.spawnSync(
    [process.execPath, join(import.meta.dir, "../src/main.ts"), "admin", "delete", "acme", "--reason", "test"],
    { env: {} },
  );
  expect(run.exitCode).toBe(2);
  expect(run.stdout.toString()).toBe("");
  expect(run.stderr.toString()).toBe("error: invalid_request: OPENBOARD_DATABASE_URL is required\n");
});
