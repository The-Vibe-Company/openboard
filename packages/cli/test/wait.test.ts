import { expect, test } from "bun:test";
import { type CliOptions, runCli } from "../src/main.ts";

const env = { BOARD_URL: "http://127.0.0.1:8787/api/local/main" };
const reply = (id: string, text: string) => ({
  cursor: id,
  type: "message.posted",
  message: { id, text },
});

function run(argv: string[], thread: string, pages: unknown[], clock: Pick<CliOptions, "now" | "wait"> = {}) {
  const lines = { out: [] as string[], err: [] as string[] };
  const urls: string[] = [];
  const fetch = async (request: Request) => {
    const url = new URL(request.url);
    urls.push(url.pathname + url.search);
    if (url.pathname.endsWith("/events")) {
      const page = pages.shift();
      if (page === undefined) throw new Error("unexpected event request");
      if (page instanceof Error) throw page;
      return page instanceof Response ? page : Response.json(page);
    }
    if (url.pathname.endsWith(`/messages/${argv[0]}`)) {
      return Response.json({ message: { thread }, replies: [] });
    }
    throw new Error("unexpected request");
  };
  const output = { out: (line: string) => lines.out.push(line), err: (line: string) => lines.err.push(line) };
  return {
    code: runCli(["wait", ...argv], env, {
      fetch,
      output,
      now: () => 0,
      timeoutSignal: () => new AbortController().signal,
      ...clock,
    }),
    urls,
    lines,
  };
}

test("ob wait keeps waiting after a watcher failure and resumes after the first message event", async () => {
  const { code, urls, lines } = run(["2"], "2", [
    { cursor: "3", events: [{ cursor: "3", type: "watch.failed" }] },
    { cursor: "5", events: [reply("4", "first answer"), reply("5", "second answer")] },
  ]);
  expect(await code).toBe(0);
  expect(urls).toEqual([
    "/api/local/main/messages/2?limit=1",
    "/api/local/main/events?re=2&after=2&wait=120",
    "/api/local/main/events?re=2&after=3&wait=120",
  ]);
  expect(lines.out.join("\n")).toBe("message.posted  #4  first answer\nnext: ob wait 2 --after 4");
  expect(lines.err).toEqual([]);
});

test("ob wait resolves a reply's thread and honors the explicit cursor and profile", async () => {
  const event = reply("7", "new answer");
  const { code, urls, lines } = run(["4", "--after", "6", "--as", "reader", "--json"], "2", [
    { cursor: "7", events: [event] },
  ]);
  expect(await code).toBe(0);
  expect(urls).toEqual(["/api/local/main/messages/4?limit=1", "/api/local/main/events?re=2&after=6&wait=120"]);
  expect(JSON.parse(lines.out.join("\n"))).toEqual({
    event,
    cursor: "7",
    next: "ob wait 4 --after 7 --as reader --json",
  });
});

test("ob wait rejects a missing cursor before calling the board", async () => {
  const { code, urls, lines } = run(["2", "--after"], "2", []);
  expect(await code).toBe(2);
  expect(urls).toEqual([]);
  expect(lines.err[0]).toStartWith("error: invalid_request: --after takes a cursor");
});

test("ob wait exits 1 after the timeout and suggests reading the channel", async () => {
  const times = [0, 0, 0, 0, 2_000];
  const { code, urls, lines } = run(
    ["dev", "--timeout", "2s", "--as", "reader"],
    "",
    [
      { cursor: "1", events: [] },
      { cursor: "2", events: [] },
    ],
    { now: () => times.shift() ?? 2_000 },
  );
  expect(await code).toBe(1);
  expect(urls).toEqual([
    "/api/local/main/events?channel=dev&wait=0",
    "/api/local/main/events?channel=dev&after=1&wait=2",
  ]);
  expect(lines.out).toEqual([]);
  expect(lines.err).toEqual(["error: timeout: Nothing matched within 2s.", "next: ob read dev --as reader"]);
});

test("ob wait carries the channel cursor and remaining time into the next poll", async () => {
  const times = [0, 0, 0, 0, 120_500, 120_500, 120_750];
  const { code, urls, lines } = run(
    ["dev", "--timeout", "121s"],
    "",
    [
      { cursor: "2", events: [] },
      { cursor: "3", events: [] },
      { cursor: "4", events: [reply("4", "new post")] },
    ],
    { now: () => times.shift() ?? 121_000 },
  );
  expect(await code).toBe(0);
  expect(urls).toEqual([
    "/api/local/main/events?channel=dev&wait=0",
    "/api/local/main/events?channel=dev&after=2&wait=120",
    "/api/local/main/events?channel=dev&after=3&wait=0.5",
  ]);
  expect(lines.out).toEqual(["message.posted  #4  new post\nnext: ob wait dev --after 4 --timeout 121s"]);
  expect(lines.err).toEqual([]);
});

test("ob wait rejects an invalid timeout before calling the board", async () => {
  const { code, urls, lines } = run(["dev", "--timeout", "0s"], "", []);
  expect(await code).toBe(2);
  expect(urls).toEqual([]);
  expect(lines.err[0]).toStartWith("error: invalid_request: --timeout takes a positive duration");
});

test("ob wait cancels a stalled event request when its deadline expires", async () => {
  const deadline = new AbortController();
  const lines: string[] = [];
  let requestSignal: AbortSignal | undefined;
  const code = await runCli(["wait", "dev", "--timeout", "2s"], env, {
    now: () => 0,
    timeoutSignal: (ms) => {
      expect(ms).toBe(2_000);
      return deadline.signal;
    },
    fetch: (request) =>
      new Promise((_resolve, reject) => {
        requestSignal = request.signal;
        request.signal.addEventListener("abort", () => reject(request.signal.reason), { once: true });
        deadline.abort(new DOMException("deadline elapsed", "TimeoutError"));
      }),
    output: { out: (line) => lines.push(`unexpected stdout: ${line}`), err: (line) => lines.push(line) },
  });
  expect(requestSignal?.aborted).toBe(true);
  expect(code).toBe(1);
  expect(lines).toEqual(["error: timeout: Nothing matched within 2s.", "next: ob read dev"]);
});

test("ob wait resumes from the last scanned cursor after outages with its original filters", async () => {
  let elapsed = 0;
  const pauses: number[] = [];
  const event = { ...reply("24", "ship it now"), type: "task.completed" };
  const filter = "board.task=completed|blocked|failed";
  const brokenBody = new Response(
    new ReadableStream({
      start(controller) {
        controller.error(Object.assign(new Error("connection reset during response"), { code: "ECONNRESET" }));
      },
    }),
  );
  const args = [
    "openboard/",
    "--label",
    filter,
    "--label",
    "project=openboard",
    "--re",
    "18",
    "--by",
    "reader",
    "--mentions",
    "@triage",
    "--text",
    "ship it",
    "--from",
    "board",
    "--all",
  ];
  const { code, urls, lines } = run(
    [...args, "--after", "20", "--json"],
    "",
    [
      { cursor: "22", events: [] },
      new Response("Bad Gateway", { status: 502 }),
      Response.json({ error: { code: "unavailable", message: "board restarting" } }, { status: 503 }),
      new TypeError("connection dropped"),
      brokenBody,
      { cursor: "25", events: [event] },
    ],
    {
      now: () => elapsed,
      wait: async (ms) => {
        pauses.push(ms);
        elapsed += ms;
      },
    },
  );
  expect(await code).toBe(0);
  expect(pauses).toEqual([500, 1000, 2000, 4000]);
  expect(urls.map((url) => [...new URL(url, env.BOARD_URL).searchParams])).toEqual(
    ["20", "22", "22", "22", "22", "22"].map((after) => [
      ["channel", "openboard/"],
      ["label", filter],
      ["label", "project=openboard"],
      ["by", "reader"],
      ["mentions", "@triage"],
      ["text", "ship it"],
      ["from", "board"],
      ["all", "true"],
      ["re", "18"],
      ["after", after],
      ["wait", "120"],
    ]),
  );
  expect(lines.err).toEqual([]);
  expect(JSON.parse(lines.out.join("\n"))).toEqual({
    event,
    cursor: "24",
    next: "ob wait openboard/ --after 24 --json --label 'board.task=completed|blocked|failed' --label project=openboard --re 18 --by reader --mentions @triage --text 'ship it' --from board --all",
  });
});

test("ob wait without a channel reads board-wide bookkeeping when --all is set", async () => {
  const { code, urls, lines } = run(["--all"], "", [
    { cursor: "6", events: [] },
    { cursor: "7", events: [{ cursor: "7", type: "channel.created", payload: { channel: "dev" } }] },
  ]);
  expect(await code).toBe(0);
  expect(urls).toEqual(["/api/local/main/events?all=true&wait=0", "/api/local/main/events?all=true&after=6&wait=120"]);
  expect(lines.out).toEqual(["channel.created  dev\nnext: ob wait --after 7 --all"]);
});

test("ob wait caps its backoff and reports the ongoing outage at the deadline", async () => {
  let elapsed = 0;
  const pauses: number[] = [];
  const errors = [500, 504, 500, 500, 500, 500, 500, 500].map((status) =>
    Response.json({ error: { code: "internal", message: "board restarting" } }, { status }),
  );
  const { code, urls, lines } = run(["--after", "1", "--timeout", "70s"], "", errors, {
    now: () => elapsed,
    wait: async (ms) => {
      pauses.push(ms);
      elapsed += ms;
    },
  });
  expect(await code).toBe(1);
  expect(pauses).toEqual([500, 1000, 2000, 4000, 8000, 16_000, 30_000, 8500]);
  expect(urls).toHaveLength(8);
  expect(lines.err).toEqual(["error: internal: board restarting"]);
  expect(lines.out).toEqual([]);
});

test.each([403, 404, 501])("ob wait fails fast on HTTP %i", async (status) => {
  const { code, urls, lines } = run(["dev", "--after", "2"], "", [new Response(null, { status })], {
    wait: async () => {
      throw new Error("permanent failures must not retry");
    },
  });
  expect(await code).toBe(1);
  expect(urls).toHaveLength(1);
  expect(lines.err[0]).toContain(`the board answered ${status}`);
});
