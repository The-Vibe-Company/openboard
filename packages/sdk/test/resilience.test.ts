import { expect, test } from "bun:test";
import { BoardError, createClient } from "../src/index.ts";

const url = "https://board.example/api/local/main";

test("retryable HTTP responses carry Retry-After, and reads wait before replay", async () => {
  const delays: number[] = [];
  const now = 1_700_000_000_000;
  const throttled = () =>
    new Response("busy", { status: 429, headers: { "retry-after": new Date(now + 3000).toUTCString() } });
  const page = { events: [], cursor: "0" };
  let attempts = 0;
  const board = createClient({
    url,
    retry: { now: () => now, sleep: async (ms) => void delays.push(ms) },
    fetch: async () => (++attempts === 2 ? Response.json(page) : throttled()),
  });
  expect(await board.readEvents({ wait: 0 })).toEqual(page);
  expect(delays).toEqual([3000]);
  const error = await board.tasks
    .claimNext({ channel: "dev", token: "caller-chosen" })
    .catch((value: unknown) => value);
  expect(error).toBeInstanceOf(BoardError);
  expect(error).toMatchObject({ status: 429, retryAfter: 3 });
  expect(attempts).toBe(3);
});

test.each([11, 3600, 86400])(
  "Retry-After of %i seconds returns the original error without waiting",
  async (seconds) => {
    let attempts = 0;
    const board = createClient({
      url,
      retry: {
        sleep: async () => {
          throw new Error("must not wait for an excessive Retry-After");
        },
      },
      fetch: async () => {
        attempts++;
        return new Response(null, { status: 503, headers: { "retry-after": String(seconds) } });
      },
    });
    const error = await board.readEvents({ wait: 0 }).catch((value: unknown) => value);
    expect(error).toBeInstanceOf(BoardError);
    expect(error).toMatchObject({ status: 503, retryAfter: seconds });
    expect(attempts).toBe(1);
  },
);

test("Retry-After of exactly ten seconds still retries", async () => {
  const delays: number[] = [];
  const page = { events: [], cursor: "0" };
  let attempts = 0;
  const board = createClient({
    url,
    retry: { sleep: async (ms) => void delays.push(ms) },
    fetch: async () =>
      ++attempts === 1 ? new Response(null, { status: 429, headers: { "retry-after": "10" } }) : Response.json(page),
  });
  expect(await board.readEvents({ wait: 0 })).toEqual(page);
  expect(delays).toEqual([10_000]);
  expect(attempts).toBe(2);
});

test("a targeted claim replays the original token even if the caller mutates the input", async () => {
  const requests: unknown[] = [];
  const claim = { epoch: 2, token: "caller-chosen", until: "tomorrow" };
  const input = { id: "9", token: claim.token };
  const board = createClient({
    url,
    retry: {
      sleep: async () => {
        input.token = "changed";
      },
    },
    fetch: async (request) => {
      requests.push(await request.json());
      if (requests.length === 1) return new Response(null, { status: 502 });
      if (requests.length === 2) return new Response(null, { status: 504 });
      return Response.json({ task: { id: "9" }, claim });
    },
  });
  expect((await board.claimTask(input)).claim).toEqual(claim);
  expect(requests).toEqual(Array(3).fill({ token: claim.token }));
});

test("a validated ETag hit returns isolated data, even after eviction during the request", async () => {
  const notes: (string | null)[] = [];
  const board = createClient({
    url,
    fetch: async (request) => {
      const channel = new URL(request.url).searchParams.get("channel");
      if (channel !== "dev") return Response.json({}, { headers: { etag: '"other"' } });
      const tag = request.headers.get("if-none-match");
      notes.push(tag);
      if (tag) {
        for (let i = 0; i < 32; i++) await board.tasks.list({ channel: `other${i}` });
        return new Response(null, { status: 304 });
      }
      return Response.json({ tasks: [], cursor: "0" }, { headers: { etag: '"dev"' } });
    },
  });
  const initial = await board.tasks.list({ channel: "dev" });
  initial.tasks.length = 1;
  expect(await board.tasks.list({ channel: "dev" })).toEqual({ tasks: [], cursor: "0" });
  expect(await board.tasks.list({ channel: "dev" })).toEqual({ tasks: [], cursor: "0" });
  expect(notes).toEqual([null, '"dev"', null]);
});

test("wait resumes a long poll at its last cursor across gateway and network failures", async () => {
  const event = {
    type: "channel.created" as const,
    cursor: "6",
    createdAt: "2026-01-01T00:00:00.000Z",
    payload: { channel: "dev", by: { actor: "fixture", principal: "fixture", profile: null } },
  };
  const delays: number[] = [];
  const cursors: (string | null)[] = [];
  const responses = [
    Response.json({ cursor: "5", events: [] }),
    new Response(null, { status: 502 }),
    new Response(null, { status: 503 }),
    new TypeError("socket closed"),
    Response.json({ cursor: "6", events: [event] }),
  ];
  const board = createClient({
    url,
    retry: { now: () => 0, random: () => 1, sleep: async (ms) => void delays.push(ms) },
    fetch: async (request) => {
      cursors.push(new URL(request.url).searchParams.get("after"));
      const response = responses.shift();
      if (!(response instanceof Response)) throw response;
      return response;
    },
  });
  expect(await board.wait({ channel: "dev", all: "true" })).toEqual(event);
  expect(cursors).toEqual([null, "5", "5", "5", "5"]);
  expect(delays).toEqual([250, 500, 1000]);
});

test("wait surfaces permanent failures and ends quietly when canceled", async () => {
  const board = createClient({ url, fetch: async () => new Response(null, { status: 401 }) });
  await expect(board.wait({ timeoutMs: 500 })).rejects.toMatchObject({ status: 401 });
  expect(await board.wait({ signal: AbortSignal.abort() })).toBeUndefined();
});

test("wait spaces out early empty long polls without delaying the head snapshot or exceeding its deadline", async () => {
  let now = 0;
  const polls: [string | null, number][] = [];
  const delays: number[] = [];
  const elapsed = [0, 0, 50, 300, 0];
  const board = createClient({
    url,
    retry: {
      now: () => now,
      sleep: async (ms) => {
        delays.push(ms);
        now += ms;
      },
    },
    fetch: async (request) => {
      const duration = elapsed.shift();
      if (duration === undefined) throw new Error("unexpected poll after the deadline");
      polls.push([new URL(request.url).searchParams.get("after"), now]);
      now += duration;
      return Response.json({ cursor: String(polls.length), events: [] });
    },
  });
  expect(await board.wait({ timeoutMs: 900 })).toBeUndefined();
  expect(polls).toEqual([
    [null, 0],
    ["1", 0],
    ["2", 250],
    ["3", 500],
    ["4", 800],
  ]);
  expect(delays).toEqual([250, 200, 100]);
});

test("canceling an abort-aware empty-page delay ends the wait quietly", async () => {
  const stop = new AbortController();
  let polls = 0;
  const board = createClient({
    url,
    retry: {
      now: () => 0,
      sleep: async (ms, signal) => {
        expect(ms).toBe(250);
        stop.abort();
        signal?.throwIfAborted();
      },
    },
    fetch: async () => {
      expect(++polls).toBe(1);
      return Response.json({ cursor: "5", events: [] });
    },
  });
  expect(await board.wait({ after: "4", signal: stop.signal })).toBeUndefined();
  expect(stop.signal.aborted).toBe(true);
});
