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

async function withWorkerInput(home: string, check: (command: string[], fd: number) => Promise<void>) {
  const fifo = join(home, "worker-input");
  expect(spawnSync("mkfifo", [fifo]).status).toBe(0);
  const fd = openSync(fifo, constants.O_RDWR);
  try {
    await check(["--", "/bin/bash", "-c", 'read -r -t 0.5 marker < "$1"', "check", fifo], fd);
  } finally {
    closeSync(fd);
  }
}

const untilChildExits = (signal?: AbortSignal) =>
  new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));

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

test.each(["text", "json"])("a request timeout uses the %s CLI error format and exits 1", (format) =>
  withHome(async (home) => {
    const timeout = AbortSignal.abort(new DOMException("request expired", "TimeoutError"));
    const cli = harness(home, undefined, {
      timeoutSignal: () => timeout,
      fetch: async (request) => {
        request.signal.throwIfAborted();
        throw new Error("expected a timed-out request");
      },
    });
    const json = format === "json";
    expect(await cli.run(...(json ? ["--json"] : []), id, "--", "/bin/sh", "-c", "exit 0")).toBe(1);
    expect(cli.out).toEqual([]);
    const message = "the board did not answer before the request timed out";
    if (json)
      expect(cli.err.map((line) => JSON.parse(line))).toEqual([{ status: 502, reason: "unreachable", message }]);
    else {
      expect(cli.err[0]).toBe(`error: unreachable: ${message}`);
      expect(cli.err[1]).toContain("Run ob doctor");
    }
  }),
);

test("renewal retries timeouts, throttling and server errors while the child keeps running", () =>
  withHome((home) =>
    withWorkerInput(home, async (command, fd) => {
      const delays: number[] = [];
      let time = now();
      let renewals = 0;
      let requestTimer = new AbortController();
      const cli = harness(
        home,
        (path) => {
          if (!path.endsWith("/renew")) return;
          switch (++renewals) {
            case 1:
              time += 5000;
              requestTimer.abort(new DOMException("request expired", "TimeoutError"));
              throw new TypeError("fetch aborted");
            case 2:
              return new Response(null, { status: 429, headers: { "retry-after": "3" } });
            case 3:
              return new Response(null, { status: 429, headers: { "retry-after": "60" } });
            case 4:
              return new Response(null, { status: 500 });
            default:
              writeSync(fd, "renewed\n");
              return Response.json({ task, until: new Date(time + 90_000).toISOString() });
          }
        },
        {
          now: () => time,
          timeoutSignal: () => {
            requestTimer = new AbortController();
            return requestTimer.signal;
          },
          wait: async (ms, signal) => {
            if (renewals >= 5) return untilChildExits(signal);
            delays.push(ms);
            time += ms;
          },
        },
      );
      expect(await cli.run(id, "--lease", "90", ...command)).toBe(0);
      expect(renewals).toBe(5);
      expect(delays).toEqual([30_000, 1000, 3000, 30_000, 1000]);
      expect(cli.calls.at(-1)?.[0]).toBe("/tasks/42/complete");
      expect(cli.out).toEqual(["completed 42"]);
      expect(cli.saved()).toEqual({});
    }),
  ));

test.each([
  ["timeout", 5000, 409, [10_000]],
  ["timeout", 5500, 503, [10_000, 500]],
  ["429", 5000, undefined, [10_000, 5000]],
] as const)("stops at lease expiry after renewal %s with %i ms left", (failure, timeLeft, releaseStatus, delays) =>
  withHome((home) =>
    withWorkerInput(home, async (command) => {
      const expiry = Date.parse(claim.until);
      let time = expiry - 10_000 - timeLeft;
      const waited: number[] = [];
      let requestTimer = new AbortController();
      const cli = harness(
        home,
        (path) => {
          if (path.endsWith("/renew")) {
            if (failure === "429") return new Response(null, { status: 429, headers: { "retry-after": "60" } });
            time += 5000;
            requestTimer.abort(new DOMException("request expired", "TimeoutError"));
            throw new TypeError("fetch aborted");
          }
          if (path.endsWith("/release")) return releaseStatus === 409 ? lost() : new Response(null, { status: 503 });
          if (path === "/messages/42") return Response.json({ message: taskState("ready") });
        },
        {
          now: () => time,
          timeoutSignal: () => {
            requestTimer = new AbortController();
            return requestTimer.signal;
          },
          wait: async (ms, signal) => {
            if (time >= expiry) return untilChildExits(signal);
            waited.push(ms);
            time += ms;
          },
        },
      );
      expect(await cli.run(id, "--json", "--lease", "30", ...command)).toBe(1);
      const timedOut = failure === "timeout";
      expect(cli.err.map((line) => JSON.parse(line))).toEqual([
        {
          status: timedOut ? 502 : 409,
          reason: timedOut ? "unreachable" : "claim_lost",
          message: timedOut
            ? "the board timed out while renewing the task lease"
            : "the task lease expired while the command ran",
        },
      ]);
      expect(waited).toEqual([...delays]);
      expect(cli.calls.map(([path]) => path)).toEqual([
        "/tasks/42/claim",
        "/tasks/42/renew",
        timedOut ? "/tasks/42/release" : "/messages/42",
      ]);
      expect(Object.values(cli.saved())).toEqual(releaseStatus === 503 ? [claim] : []);
    }),
  ),
);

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
          await untilChildExits(signal);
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
