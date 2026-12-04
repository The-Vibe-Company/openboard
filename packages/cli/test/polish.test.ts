import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type CliOptions, runCli } from "../src/main.ts";

const env = { BOARD_URL: "https://board.example/api/acme/main" };

async function invoke(args: string[], options: CliOptions = {}, overrides = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const output = { out: (s: string) => out.push(s), err: (s: string) => err.push(s) };
  const code = await runCli(args, { ...env, ...overrides }, { ...options, output });
  return { code, out, err };
}

test.each([true, false])("boards pairs --url with the correct credential (bound: %s)", async (bound) => {
  const result = await invoke(
    ["boards", "--url", "https://other.example/api/other/dev"],
    {
      async fetch(req) {
        expect(req.url).toBe("https://other.example/api/x/orgs/other/boards");
        expect(req.headers.has("authorization")).toBe(!bound);
        return Response.json({ boards: [{ slug: "dev", name: "Development" }] });
      },
    },
    { BOARD_TOKEN: "fixture", BOARD_URL: bound ? env.BOARD_URL : undefined },
  );
  expect(result).toEqual({ code: 0, out: ["dev  Development"], err: [] });
});

test.each(["👀", ":eyes:"])("react normalizes %s to a reaction short name", async (emoji) => {
  const result = await invoke(["react", "2", emoji], {
    async fetch(req) {
      expect(await req.json()).toEqual({ emoji: "eyes" });
      return Response.json({ ok: true });
    },
  });
  expect(result.code).toBe(0);
});

async function withHome(run: (home: string) => Promise<void>) {
  const home = mkdtempSync(join(tmpdir(), "ob-polish-"));
  try {
    await run(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test.each(["blocked", "waiting", "completed"])(
  "settling a %s task without a claim gives state-aware guidance",
  (state) =>
    withHome(async (HOME) => {
      const result = await invoke(
        ["tasks", state === "completed" ? "renew" : "complete", "42", "--json"],
        {
          async fetch(req) {
            expect(req.method).toBe("GET");
            return req.url.endsWith("/me")
              ? Response.json({ actor: "actor" })
              : Response.json({ message: { task: { state } } });
          },
        },
        { HOME },
      );
      expect(result.code).toBe(1);
      expect(JSON.parse(result.err[0] ?? "")).toMatchObject({
        status: 409,
        reason: "claim_lost",
        hint: expect.stringContaining(state),
      });
    }),
);

test("claim --ready supports waits longer than one server poll", () =>
  withHome(async (HOME) => {
    let now = 0;
    const holds: number[] = [];
    const result = await invoke(
      ["tasks", "claim", "--ready", "dev", "--wait", "10m"],
      {
        now: () => now,
        async fetch(req) {
          const { channel, wait } = await req.json();
          expect(channel).toBe("dev");
          holds.push(wait);
          now += wait * 1000;
          return Response.json({ task: null });
        },
      },
      { HOME },
    );
    expect(result.code).toBe(0);
    expect(holds).toEqual([120, 120, 120, 120, 120]);
  }));
