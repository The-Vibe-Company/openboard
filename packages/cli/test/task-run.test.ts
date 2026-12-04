import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { closeSync, constants, mkdtempSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { type CliOptions, runCli } from "../src/main.ts";

const board = "https://board.example/api/acme/main";
const id = "42";
const claim = { epoch: 3, token: "test claim credential", until: "2026-01-01T00:02:00Z" };
const now = () => Date.parse("2026-01-01T00:00:00Z");
const task = { id, version: 7, task: { state: "claimed", epoch: 3, claim: { actor: "worker", until: claim.until } } };
const lost = () => Response.json({ error: { code: "claim_lost", message: "lease ended" } }, { status: 409 });
const taskState = (state: string) => ({ ...task, task: { ...task.task, state, claim: null } });

async function withHome(check: (home: string) => Promise<void>) {
  const home = mkdtempSync(join(tmpdir(), "ob-tasks-run-"));
  try {
    await check(home);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

function harness(home: string, respond?: (path: string) => Response | undefined, options?: CliOptions) {
  const out: string[] = [];
  const err: string[] = [];
  const calls: [string, unknown][] = [];
  const output = { out: (line: string) => out.push(line), err: (line: string) => err.push(line) };
  const fetch = async (request: Request) => {
    const path = request.url.slice(board.length).split("?")[0] ?? "";
    const data: unknown = request.method === "GET" ? null : await request.json();
    calls.push([path, data]);
    const response = respond?.(path);
    if (response) return response;
    if (path.endsWith("/claim")) return Response.json({ task, claim });
    expect(path).toMatch(/^\/tasks\/42\/(complete|fail|release)$/);
    return Response.json({ task });
  };
  return {
    run: (...args: string[]) =>
      runCli(["tasks", "run", ...args], { BOARD_URL: board, HOME: home }, { fetch, output, now, ...options }),
    calls,
    out,
    err,
    saved: () => JSON.parse(readFileSync(join(home, ".config/openboard/claims.json"), "utf8")),
  };
}

test("runs by ID with BOARD_TASK, forwards literal arguments and completes with the supplied result", () =>
  withHome(async (home) => {
    const cli = harness(home);
    const script = 'test "$BOARD_TASK/$1/$2" = "42/--json/--as"';
    const command = ["/bin/sh", "-c", script, "check", "--json", "--as"];
    expect(await cli.run("#42", "--result", "checks passed", "--", ...command)).toBe(0);
    expect(cli.out).toEqual(["completed 42"]);
    expect(cli.calls).toEqual([
      ["/tasks/42/claim", {}],
      ["/tasks/42/complete", { epoch: 3, token: claim.token, result: "checks passed" }],
    ]);
  }));

test("passes queue filters and the lease, then records and returns the child exit code", () =>
  withHome(async (home) => {
    const cli = harness(home);
    const queue = ["--ready=work/", "--from=ob:user:owner", "--label=kind=fix", "--label=lane=cli"];
    expect(await cli.run(...queue, "--wait", "1m", "--lease", "2m", "--", "/bin/sh", "-c", "exit 7")).toBe(7);
    expect(cli.calls).toEqual([
      [
        "/tasks/claim",
        { channel: "work/", from: ["ob:user:owner"], label: { kind: "fix", lane: "cli" }, wait: 5, lease: 120 },
      ],
      ["/tasks/42/fail", { epoch: 3, token: claim.token, reason: "exited 7" }],
    ]);
    expect(cli.out).toEqual(["failed 42"]);
  }));

test("a missing executable releases the claim", () =>
  withHome(async (home) => {
    const cli = harness(home);
    expect(await cli.run(id, "--", join(home, "missing"))).toBe(1);
    expect(cli.calls.at(-1)).toEqual(["/tasks/42/release", { epoch: 3, token: claim.token }]);
    expect(cli.err[0]).toContain("could not start the task command");
    expect(cli.saved()).toEqual({});
  }));

test.each([
  ["completed", 90, "worker"],
  ["blocked", 30, "worker"],
  ["canceled", 90, "worker"],
  ["canceled", 90, "other worker"],
  ["ready", 90, "worker"],
] as const)("renews and checks %s before deciding whether the child may finish", (state, lease, actor) =>
  withHome(async (home) => {
    const fifo = join(home, "continue");
    expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
    const fd = openSync(fifo, constants.O_RDWR);
    let renewals = 0;
    const intervals: number[] = [];
    const allowed = state !== "ready" && actor === "worker";
    const needsEvent = state === "blocked" || state === "canceled";
    const cli = harness(
      home,
      (path) => {
        if (path.endsWith("/renew")) {
          return ++renewals === 1 ? Response.json({ task, until: claim.until }) : lost();
        }
        if (allowed && path === (needsEvent ? "/events" : "/messages/42")) writeSync(fd, "continue\n");
        if (path === "/messages/42") return Response.json({ message: taskState(state) });
        if (path === "/events")
          return Response.json({ events: [{ type: `task.${state}`, payload: { by: { actor } } }] });
      },
      {
        wait: async (ms, signal) => {
          if (ms >= 10_000) {
            intervals.push(ms);
            return;
          }
          // Keep the forced kill timer pending until the child exits.
          await new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
        },
      },
    );
    try {
      const script = 'test -s "$HOME/.config/openboard/claims.json" && read -r -t 0.5 marker < "$1"';
      const code = await cli.run(id, "--lease", String(lease), "--", "/bin/bash", "-c", script, "check", fifo);
      expect(code).toBe(allowed ? 0 : 1);
      expect(intervals).toEqual([(lease * 1000) / 3, (lease * 1000) / 3]);
      expect(cli.calls).toEqual([
        ["/tasks/42/claim", { lease }],
        ["/tasks/42/renew", { epoch: 3, token: claim.token, lease }],
        ["/tasks/42/renew", { epoch: 3, token: claim.token, lease }],
        ["/messages/42", null],
        ...(needsEvent ? ([["/events", null]] satisfies [string, unknown][]) : []),
      ]);
      expect(cli.out).toEqual(allowed ? [`${state} 42`] : []);
      expect(cli.saved()).toEqual({});
    } finally {
      closeSync(fd);
    }
  }),
);

test("a claim already settled at child exit keeps its original outcome and reason", () =>
  withHome(async (home) => {
    const selfSettled = { ...task, task: { ...task.task, state: "failed", reason: "reported by child" } };
    const cli = harness(home, (path) => {
      if (path.endsWith("/complete")) return lost();
      if (path === "/messages/42") return Response.json({ message: selfSettled });
    });
    expect(await cli.run("--json", id, "--", "/bin/sh", "-c", "exit 0")).toBe(0);
    expect(JSON.parse(cli.out[0] ?? "")).toEqual({ task: selfSettled, outcome: "failed" });
    expect(cli.saved()).toEqual({});
  }));

function runWrapper(home: string, command: string) {
  const entry = new URL("../src/main.ts", import.meta.url).href;
  const script = `
    import {runCli} from ${JSON.stringify(entry)};
    const task = ${JSON.stringify(task)};
    const fetch = async (request) => {
      if (request.url.endsWith("/claim")) return Response.json({ task, claim: ${JSON.stringify(claim)} });
      if (request.url.endsWith("/complete")) return Response.json({ task });
      if (request.url.endsWith("/release")) {
        process.stderr.write("released");
        return Response.json({ task });
      }
      throw new Error("unexpected request");
    };
    process.exitCode = await runCli(["tasks", "run", "42", "--json", "--", "/bin/sh", "-c", ${JSON.stringify(command)}],
      { HOME: ${JSON.stringify(home)}, BOARD_URL: ${JSON.stringify(board)} }, { fetch, now: ${now} });
  `;
  return Bun.spawn([process.execPath, "-e", script], { stdin: "pipe", stderr: "pipe", timeout: 1000 });
}

test.each([
  ["echo child", 0, "child\n"],
  ['trap "exit 0" TERM; kill -TERM "$PPID"; read -r line', 143, "released"],
] as const)("isolates JSON output and releases on SIGTERM (%s)", (command, expectedCode, expectedStderr) =>
  withHome(async (home) => {
    const wrapper = runWrapper(home, command);
    const [code, stdout, stderr] = await Promise.all([
      wrapper.exited,
      new Response(wrapper.stdout).text(),
      new Response(wrapper.stderr).text(),
    ]);
    expect(code).toBe(expectedCode);
    expect(stderr).toBe(expectedStderr);
    if (code === 0) expect(JSON.parse(stdout)).toMatchObject({ outcome: "completed" });
    else expect(stdout).toBe("");
  }),
);
