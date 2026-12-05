import { afterEach, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { logRequest } from "../src/log.ts";
import { type createApp, jsonLogger, mintLocalOwnerToken } from "../src/index.ts";
import { BOARD_URL, call, failingBoardLookup, LOCAL_OWNER, makeApp, NOW, OWNER, PUBLIC_URL } from "./support/app.ts";

let app: ReturnType<typeof createApp>;
afterEach(() => app?.close());

/** An app whose clock moves 7 ms per reading and whose logger keeps every line it prints, parsed. */
function loggedApp(failLookup = false, webDir?: string) {
  const lines: Record<string, unknown>[] = [];
  let clock = NOW;
  const now = () => {
    clock += 7;
    return clock;
  };
  app = makeApp({
    now,
    webDir,
    ...(failLookup && { store: failingBoardLookup(now) }),
    log: jsonLogger({ now, write: (line) => lines.push(JSON.parse(line)) }),
  });
  return lines;
}

const requestLines = (lines: readonly Record<string, unknown>[]) => lines.filter((line) => line.msg === "request");

describe("one JSON log line per request", () => {
  test("prints the operation, organization, actor, status, duration and response size of a post", async () => {
    const lines = loggedApp();
    await call(app, "POST", "/messages", { channel: "dev", text: "hello" });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual({
      t: expect.any(Number),
      level: "info",
      msg: "request",
      request_id: "req-1",
      req: "POST /api/local/main/messages",
      op: "postMessage",
      org: "local",
      actor: LOCAL_OWNER,
      status: 201,
      ms: expect.any(Number),
      tx_bytes: expect.any(Number),
    });
    expect(lines[0]?.ms).toBeGreaterThan(0);
    expect(lines[0]?.ms).toBeLessThan(1_000);
    expect(lines[0]?.tx_bytes).toBeGreaterThan(0);
  });

  test("prints known fields for routing failures", async () => {
    const lines = loggedApp();
    await app.fetch(new Request("http://127.0.0.1:8787/elsewhere?token=x"));
    await call(app, "GET", "/nowhere");
    await app.fetch(new Request(`${PUBLIC_URL}/mcp/local/main`));
    expect(requestLines(lines)).toMatchObject([
      { req: "GET /elsewhere", op: null, org: null, actor: null, status: 404, level: "warn", reason: "not_found" },
      { req: "GET /api/local/main/nowhere", org: "local", status: 404, level: "warn", reason: "not_found" },
      { req: "GET /mcp/local/main", org: "local", status: 405, level: "warn", reason: "invalid_request" },
    ]);
    expect(JSON.stringify(lines)).not.toContain("token=x");
  });

  test("prints the request line after the error line when the store fails", async () => {
    const lines = loggedApp(true);
    expect((await call(app, "POST", "/messages", { channel: "dev", text: "hello" })).status).toBe(500);
    expect(lines).toMatchObject([
      { level: "error", msg: "request failed", reason: "internal" },
      { level: "error", msg: "request", op: "postMessage", status: 500, reason: "internal" },
    ]);
    expect(lines[0]).not.toHaveProperty("stack");
    expect(JSON.stringify(lines)).not.toContain("board lookup failed");
    expect(lines[1]?.ms).toBeGreaterThan(0);
    expect(lines[1]?.ms).toBeLessThan(1_000);
  });

  test("logs a draining instance's BoardError with its catalogued code", async () => {
    const lines = loggedApp();
    await app.drain();
    expect((await call(app, "GET", "/channels")).status).toBe(503);
    expect(lines).toMatchObject([{ level: "error", msg: "request", status: 503, reason: "unavailable" }]);
    expect(JSON.stringify(lines)).not.toContain("the instance is draining");
  });
});

describe("request byte counts", () => {
  test("records a cache hit without a response body", async () => {
    const lines = loggedApp();
    const response = await app.fetch(
      new Request(`${BOARD_URL}/channels`, {
        headers: { authorization: `Bearer ${OWNER.token}`, "if-none-match": "*" },
      }),
    );
    expect(response.status).toBe(304);
    expect(lines).toMatchObject([{ level: "info", status: 304, cache: "304", tx_bytes: 0 }]);
  });

  test("records Content-Length and zero bytes on HEAD", async () => {
    const lines = loggedApp(false, join(import.meta.dir, "fixtures/web"));
    const url = `${PUBLIC_URL}/assets/app-hash.txt`;
    const get = await app.fetch(new Request(url));
    const head = await app.fetch(new Request(url, { method: "HEAD" }));
    expect(get.headers.get("content-length")).toBe("22");
    expect(head.headers.get("content-length")).toBe("22");
    expect(lines).toMatchObject([
      { status: 200, tx_bytes: 22 },
      { status: 200, tx_bytes: 0 },
    ]);
  });
});

describe("sensitive request data", () => {
  test("never prints the body of a request", async () => {
    const lines = loggedApp();
    await call(app, "POST", "/messages", { channel: "dev", text: "a private plan" });
    expect(JSON.stringify(lines)).not.toContain("a private plan");
  });

  test("prints a refused credential's request without the credential", async () => {
    /** Fixed bytes, so no token-shaped string is written in this file (docs/codebase.md 6.1). */
    const stranger = mintLocalOwnerToken(new Uint8Array(42).fill(9));
    const lines = loggedApp();
    for (const token of [stranger.token, OWNER.token]) {
      await app.fetch(
        new Request(`${BOARD_URL}/messages`, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body: JSON.stringify({ channel: "dev", text: "hi" }),
        }),
      );
    }
    expect(lines.map(({ op, org, actor, status }) => ({ op, org, actor, status }))).toEqual([
      { op: "postMessage", org: "local", actor: null, status: 401 },
      { op: "postMessage", org: "local", actor: LOCAL_OWNER, status: 201 },
    ]);
    const printed = JSON.stringify(lines);
    for (const secret of [stranger.token, OWNER.token, "Bearer"]) expect(printed).not.toContain(secret);
  });
  test("redacts the device approval code from request paths before route matching", async () => {
    const lines = loggedApp();
    const path = `${PUBLIC_URL}/api/x/auth/device/AAAA-AAAA-AAAA-AAAA`;
    await app.fetch(new Request(path));
    await app.fetch(new Request(path, { method: "DELETE" }));
    expect(requestLines(lines).map(({ req, op }) => ({ req, op }))).toEqual([
      { req: "GET /api/x/auth/device/[redacted]", op: "previewDeviceSignIn" },
      { req: "DELETE /api/x/auth/device/[redacted]", op: null },
    ]);
  });
});

test("drops sensitive keys at every depth and preserves operational fields", () => {
  const lines: string[] = [];
  const log = jsonLogger({ now: () => NOW, write: (line) => lines.push(line) });
  const fields = {
    ownerToken: "credential",
    client_secret: "credential",
    requestBody: { text: "private message" },
    context: "retrying",
    attempts: [
      {
        Authorization: "credential",
        "Set-Cookie": "credential",
        PASSWORD: "credential",
        webhookSignature: "credential",
        signing_key: "credential",
        messageText: "private message",
        text: "private message",
        status: 403,
      },
    ],
  };

  log.info("attempt", fields);
  log.error("failed", fields);

  expect(lines.map((line) => JSON.parse(line))).toEqual([
    { t: NOW, level: "info", msg: "attempt", context: "retrying", attempts: [{ status: 403 }] },
    { t: NOW, level: "error", msg: "failed", context: "retrying", attempts: [{ status: 403 }] },
  ]);
});

test.each([
  ["debug", ["info", "warn", "error"]],
  ["info", ["info", "warn", "error"]],
  ["warn", ["warn", "error"]],
  ["error", ["error"]],
] as const)("emits severities at or above %s", (level, expected) => {
  const lines: string[] = [];
  const log = jsonLogger({ level, now: () => NOW, write: (line) => lines.push(JSON.parse(line).level) });
  log.info("info", {});
  log.warn("warn");
  log.error("error", {});
  expect(lines).toEqual([...expected]);
});

test("records zero bytes for 204 and omits byte counts for undelimited streams", () => {
  const lines: Record<string, unknown>[] = [];
  const log = jsonLogger({ now: () => NOW, write: (line) => lines.push(JSON.parse(line)) });
  const fields = { req: "GET /fixture", op: null, org: null, actor: null };
  logRequest(log, fields, "GET", new Response(null, { status: 204 }), 0);
  logRequest(log, fields, "GET", new Response(new ReadableStream()), 0);
  expect(lines[0]).toMatchObject({ status: 204, tx_bytes: 0 });
  expect(lines[1]).not.toHaveProperty("tx_bytes");
});
