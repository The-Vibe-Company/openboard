import { afterEach, describe, expect, test } from "bun:test";
import { matchesIfNoneMatch, mergeVary } from "../../src/http/respond.ts";
import { BOARD_URL, call, makeApp, OWNER } from "../support/app.ts";

let app: ReturnType<typeof makeApp>;
afterEach(() => app?.close());

function get(path: string, headers: Record<string, string> = {}) {
  return app.fetch(
    new Request(`${BOARD_URL}${path}`, {
      headers: { authorization: `Bearer ${OWNER.token}`, ...headers },
    }),
  );
}

describe("stateless weak ETag and 304 Not Modified on safe board reads", () => {
  test.each([
    ["listChannels", "/channels"],
    ["listActors", "/actors"],
    ["countTasks", "/tasks/counts"],
    ["listThreads", "/threads?channel=dev"],
    ["listTasks", "/tasks?channel=dev"],
    ["listMessages", "/messages?channel=dev"],
    ["readPost", "/posts/fixture"],
    ["listSchedules", "/schedules"],
    ["listSchemas", "/schemas"],
  ])("%s emits weak ETag with Vary and answers 304 when If-None-Match matches", async (_op, path) => {
    app = makeApp();
    await call(app, "POST", "/tasks", { channel: "dev", text: "Ship caching" });
    await call(app, "POST", "/messages", { channel: "dev", text: "Original post", id: "fixture" });

    const first = await get(path);
    expect(first.status).toBe(200);
    const etag = first.headers.get("etag");
    expect(etag).toMatch(/^W\/"[A-Za-z0-9_-]{24}"$/);
    expect(first.headers.get("cache-control")).toBe("private, no-cache");
    expect(first.headers.get("vary")).toBe("Authorization, Cookie, x-board-profile, x-board-can, Accept-Encoding");
    await first.json();

    const cached = await get(path, { "if-none-match": etag ?? "" });
    expect(cached.status).toBe(304);
    expect(await cached.text()).toBe("");
    expect(cached.headers.get("etag")).toBe(etag);
    expect(cached.headers.get("cache-control")).toBe("private, no-cache");
    expect(cached.headers.get("vary")).toBe(first.headers.get("vary"));
    expect(cached.headers.get("content-type")).toBeNull();

    const strongTag = (etag ?? "").replace(/^W\//, "");
    const multi = await get(path, { "if-none-match": `"stale", ${strongTag}` });
    expect(multi.status).toBe(304);

    const wildcard = await get(path, { "if-none-match": "*" });
    expect(wildcard.status).toBe(304);
  });

  test("returns 200 with a new ETag after the representation changes", async () => {
    app = makeApp();
    await call(app, "POST", "/tasks", { channel: "dev", text: "First task" });

    const before = await get("/tasks?channel=dev");
    const oldEtag = before.headers.get("etag") ?? "";
    expect(oldEtag).toMatch(/^W\/"/);

    const countsBefore = await get("/tasks/counts?channel=dev");
    const oldCountsEtag = countsBefore.headers.get("etag") ?? "";

    await call(app, "POST", "/tasks", { channel: "dev", text: "Second task" });

    const after = await get("/tasks?channel=dev", { "if-none-match": oldEtag });
    expect(after.status).toBe(200);
    expect(after.headers.get("etag")).not.toBe(oldEtag);
    expect(((await after.json()) as { tasks: unknown[] }).tasks).toHaveLength(2);

    const countsAfter = await get("/tasks/counts?channel=dev", { "if-none-match": oldCountsEtag });
    expect(countsAfter.status).toBe(200);
    expect(countsAfter.headers.get("etag")).not.toBe(oldCountsEtag);
    expect(((await countsAfter.json()) as { counts: { open: number } }).counts.open).toBe(2);
  });
});

test("never bypasses auth on If-None-Match and skips non-targeted operations", async () => {
  app = makeApp();
  const unauth = await app.fetch(new Request(`${BOARD_URL}/channels`, { headers: { "if-none-match": "*" } }));
  expect(unauth.status).toBe(401);

  const me = await get("/me", { "if-none-match": "*" });
  expect(me.status).toBe(200);
  expect(me.headers.get("etag")).toBeNull();

  const events = await get("/events", { "if-none-match": "*" });
  expect(events.status).toBe(200);
  expect(events.headers.get("etag")).toBeNull();
  expect(events.headers.get("vary")).toBe("Accept, Accept-Encoding");
});

test("matchesIfNoneMatch and mergeVary follow RFC 9110 rules", () => {
  expect(matchesIfNoneMatch(null, 'W/"abc"')).toBe(false);
  expect(matchesIfNoneMatch("", 'W/"abc"')).toBe(false);
  expect(matchesIfNoneMatch("*", 'W/"abc"')).toBe(true);
  expect(matchesIfNoneMatch('w/"abc"', 'W/"abc"')).toBe(false);
  expect(matchesIfNoneMatch('"a,b", W/"abc"', 'W/"abc"')).toBe(true);
  expect(matchesIfNoneMatch('"a\\", "abc"', 'W/"abc"')).toBe(true);
  expect(matchesIfNoneMatch('"other"', 'W/"abc"')).toBe(false);

  const headers = new Headers({ vary: "Accept" });
  mergeVary(headers, "Authorization", "accept", "Cookie");
  expect(headers.get("vary")).toBe("Accept, Authorization, Cookie");
});
