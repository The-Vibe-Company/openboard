import { expect, test } from "bun:test";
import { runCli } from "../src/main.ts";

const env = { BOARD_URL: "http://127.0.0.1:8787/api/local/main" };
const message = (id: string, text: string) => ({ id, text, by: { actor: "ada" }, createdAt: "2026-01-01T00:00:00Z" });

function run(argv: string[], answer: unknown, status = 200, extra: Record<string, unknown> = {}) {
  const lines = { out: [] as string[], err: [] as string[] };
  const urls: string[] = [];
  const fetch = async (request: Request) => {
    urls.push(request.url);
    const path = new URL(request.url).pathname.split("/").at(-1) ?? "";
    return Response.json(Object.hasOwn(extra, path) ? extra[path] : answer, { status });
  };
  const output = { out: (line: string) => lines.out.push(line), err: (line: string) => lines.err.push(line) };
  return { code: runCli(argv, env, { fetch, output, now: () => Date.parse("2026-01-01T00:01:00Z") }), lines, urls };
}

test("ob read <id> prints the message, then each reply indented under it", async () => {
  const thread = { message: message("1", "hello"), replies: [message("2", "on it"), message("3", "done\nnotes")] };
  const { code, lines, urls } = run(["read", "1"], thread);
  expect(await code).toBe(0);
  expect(lines.out).toEqual(["#1  ada\n  hello", "  #2  ada\n    on it", "  #3  ada\n    done\n    notes"]);
  expect(urls).toEqual([`${env.BOARD_URL}/messages/1`]);
});

test("ob read <id> --json prints the thread as the board answers it", async () => {
  const thread = { message: message("1", "hello"), replies: [] };
  const { code, lines } = run(["read", "1", "--json"], thread);
  expect(await code).toBe(0);
  expect(JSON.parse(lines.out.join("\n"))).toEqual(thread);
});

test("ob read <id> shows the full safe task thread with a filtered reply and the attachment ID", async () => {
  const attachment = "att_00000000-0000-0000-0000-000000000001";
  const thread = {
    message: {
      ...message("10", "First line\r\nOver to @[ada], @[worker], and @[gone]\nNext \u001b[2J"),
      author: { handle: "ada", name: "Ada\nWriter" },
      editedAt: "2026-01-01T00:00:15Z",
      labels: { team: "cli" },
      attachments: [{ id: attachment, name: "trace\u009b.log", type: "text/plain", size: 42 }],
      reactions: { thumbsup: ["ada"] },
      blocks: [{ schema: "result", version: 1, data: { ok: true } }],
      task: {
        state: "claimed",
        claim: { actor: "worker", until: "2026-01-01T00:15:00Z" },
        needs: ["9"],
      },
    },
    replies: [
      { ...message("11", "Status\nSecond line"), labels: { status: "done" } },
      { ...message("12", "Scoping notes"), labels: { status: "pending" } },
    ],
    cursor: "13",
  };
  const args = ["read", "10", "--after", "10", "--limit", "2", "--label", "team", "--label", "status=done|ready"];
  const { code, lines, urls } = run(args, thread, 200, { actors: { actors: [{ id: "worker", handle: "fixer" }] } });
  expect(await code).toBe(0);
  expect(urls).toEqual([`${env.BOARD_URL}/messages/10?after=10&limit=2`, `${env.BOARD_URL}/actors`]);
  expect(lines.out.join("\n")).toBe(
    [
      "#10  Ada\\u{a}Writer (edited)  [team=cli]",
      "  First line",
      "  Over to @ada, @fixer, and @[gone]",
      "  Next \\u{1b}[2J",
      "  task claimed · by worker until 2026-01-01T00:15:00Z · needs #9",
      `  file trace\\u{9b}.log · text/plain · 42 B · ${attachment}`,
      '  data result@1 · {"ok":true}',
      "  :thumbsup: ada",
      "  #11  ada  [status=done]",
      "    Status",
      "    Second line",
    ].join("\n"),
  );
  const json = run([...args, "--json"], thread);
  expect(await json.code).toBe(0);
  expect(JSON.parse(json.lines.out.join("\n"))).toEqual({ ...thread, replies: thread.replies.slice(0, 1) });
  expect(json.urls).toEqual(urls.slice(0, 1));
});

test("ob read reuses mention details and leaves inline code literal without querying the actor directory", async () => {
  const thread = {
    message: {
      ...message("1", 'Hi @[worker], see `@[example]`\n~~~json#demo@1\n{"example":"@[in-data]"}\n~~~'),
      mentions: [{ written: "@fixer", actor: { id: "worker", handle: "fixer" }, candidates: [] }],
    },
    replies: [],
  };
  const { code, lines, urls } = run(["read", "1"], thread);
  expect(await code).toBe(0);
  expect(lines.out).toEqual([
    '#1  ada\n  Hi @fixer, see `@[example]`\n  ~~~json#demo@1\n  {"example":"@[in-data]"}\n  ~~~',
  ]);
  expect(urls).toEqual([`${env.BOARD_URL}/messages/1`]);
});

test("ob read preserves unclosed actor openers and renders subsequent references", async () => {
  const thread = {
    message: message("1", "cc @[external:T0123 @[external:T0123:U0456] @[outer[inner] @[(@bob"),
    replies: [],
  };
  const { code, lines, urls } = run(["read", "1"], thread, 200, {
    actors: {
      actors: [
        { id: "external:T0123", handle: "unclosed" },
        { id: "external:T0123:U0456", handle: "ada" },
        { id: "outer[inner", handle: "nested" },
      ],
    },
  });
  expect(await code).toBe(0);
  expect(lines.out).toEqual(["#1  ada\n  cc @[external:T0123 @ada @nested @[(@bob"]);
  expect(urls).toEqual([`${env.BOARD_URL}/messages/1`, `${env.BOARD_URL}/actors`]);
});

test("ob read resolves and renders references after a long run of unclosed actor openers", async () => {
  const prefix = "@[(".repeat(40_000);
  const id = "external:T0123:U0456";
  const thread = { message: message("1", `${prefix} @[${id}]`), replies: [] };
  const start = performance.now();
  const { code, lines, urls } = run(["read", "1"], thread, 200, { actors: { actors: [{ id, handle: "ada" }] } });
  expect(await code).toBe(0);
  expect(performance.now() - start).toBeLessThan(1_000);
  expect(lines.out).toEqual([`#1  ada\n  ${prefix} @ada`]);
  expect(urls).toEqual([`${env.BOARD_URL}/messages/1`, `${env.BOARD_URL}/actors`]);
});

test("ob reply <id> <text> posts in the thread and prints the reply's ID", async () => {
  const requests: { url: string; body: unknown }[] = [];
  const lines: string[] = [];
  const fetch = async (request: Request) => {
    requests.push({ url: request.url, body: await request.json() });
    const answer = { message: { ...message("2", "on it"), re: "1" } };
    return new Response(JSON.stringify(answer), { status: 201, headers: { "content-type": "application/json" } });
  };
  const output = { out: (line: string) => lines.push(line), err: () => {} };
  expect(await runCli(["reply", "1", "on it", "--idempotency-key", "reply-1"], env, { fetch, output })).toBe(0);
  expect(lines).toEqual(["2"]);
  expect(requests).toEqual([{ url: `${env.BOARD_URL}/messages`, body: { re: "1", text: "on it", id: "reply-1" } }]);
});

test("ob post --help shows the channel as required, since a post without one reads text as the channel", async () => {
  const lines: string[] = [];
  const output = { out: (line: string) => lines.push(line), err: () => {} };
  expect(await runCli(["post", "--help"], env, { output })).toBe(0);
  expect(lines[0]).toStartWith("ob post <channel> <text>");
});

test("ob read <channel> prints a summary per thread and previews its latest reply", async () => {
  const page = {
    threads: [
      { message: message("2", "quiet"), replies: 0, last: null },
      { message: message("1", "busy"), replies: 1, last: message("3", "on it") },
    ],
    cursor: "3",
  };
  const { code, lines, urls } = run(["read", "dev"], page);
  expect(await code).toBe(0);
  expect(lines.out).toEqual([
    "#2  ada · 1m  quiet  (0 replies)",
    "#1  ada · 1m  busy  (1 reply)",
    "  Latest reply: #3  on it",
    "cursor: 3",
    "new since then: ob read dev --after 3",
  ]);
  expect(urls).toEqual([`${env.BOARD_URL}/threads?channel=dev`]);
});

test("ob read forwards the reply cursor and limit for a message ID", async () => {
  const thread = { message: message("1", "hello"), replies: [] };
  const { code, urls } = run(["read", "1", "--after", "2", "--limit", "3"], thread);
  expect(await code).toBe(0);
  expect(urls).toEqual([`${env.BOARD_URL}/messages/1?after=2&limit=3`]);
});

test.each(["1031.1024", "not-an-id"])(
  "ob read rejects %s without suggesting an unusable wait cursor",
  async (after) => {
    const { code, lines, urls } = run(["read", "1024", "--after", after], {});
    expect(await code).toBe(1);
    expect(urls).toEqual([]);
    expect(lines.err).toEqual([
      "error: invalid_request: --after on a thread takes a message ID from that thread, not a feed cursor.",
      "Pass the thread root ID or one of its reply IDs. To wait for updates, use a decimal board cursor with ob wait.",
      "next: ob read 1024",
    ]);
  },
);

test.each([
  ["1024", "1031", true],
  ["1025", "1031", true],
  ["1024", "1033", false],
])("ob read %s --after %s only suggests a usable wait command for the root", async (id, after, canWait) => {
  const refusal = { error: { code: "invalid_request", message: "after: that ID isn't a message of this thread" } };
  const board = "https://other.example/api/acme/main";
  const err: string[] = [];
  const urls: string[] = [];
  const code = await runCli(["--url", board, "read", id, "--after", after, "--json"], env, {
    output: { out: () => {}, err: (line) => err.push(line) },
    async fetch(request) {
      urls.push(request.url);
      if (new URL(request.url).searchParams.has("after")) return Response.json(refusal, { status: 400 });
      return Response.json({ message: message("1024", "root"), replies: [], cursor: "1032" });
    },
  });
  expect(code).toBe(1);
  expect(urls).toEqual([`${board}/messages/${id}?after=${after}`, `${board}/messages/${id}?limit=1`]);
  expect(JSON.parse(err.join("\n"))).toMatchObject({
    status: 400,
    reason: "invalid_request",
    message: "--after on a thread takes a message ID from that thread, not a feed cursor.",
    next: [
      { kind: "run", argv: ["ob", "--url", board, "read", id] },
      ...(canWait ? [{ kind: "run", argv: ["ob", "--url", board, "wait", "--re", "1024", "--after", after] }] : []),
    ],
  });
});

test("ob read leaves other invalid_request errors alone when --after is present", async () => {
  const refusal = { error: { code: "invalid_request", message: "invalid thread limit" } };
  const { code, lines } = run(["read", "1024", "--after", "1031"], refusal, 400);
  expect(await code).toBe(1);
  expect(lines.err).toEqual(["error: invalid_request: invalid thread limit"]);
});

test("ob read <channel> --after resumes a full page without skipping threads below the board head", async () => {
  const page = { threads: [{ message: message("3", "later"), replies: 0, last: null }], cursor: "5" };
  const { code, lines, urls } = run(["read", "dev", "--after", "2", "--limit", "1"], page);
  expect(await code).toBe(0);
  expect(lines.out).toEqual([
    "#3  ada · 1m  later  (0 replies)",
    "cursor: 5",
    "more since then: ob read dev --after 3 --limit 1",
  ]);
  expect(urls).toEqual([`${env.BOARD_URL}/threads?channel=dev&after=2&limit=1`]);
});

test("ob read <channel> --before --after prints the board's refusal and exits 1", async () => {
  const refusal = { error: { code: "invalid_request", message: "pass one" } };
  const { code, lines, urls } = run(["read", "dev", "--before", "4.4", "--after", "1"], refusal, 400);
  expect(await code).toBe(1);
  expect(lines.err).toEqual(["error: invalid_request: pass one"]);
  expect(urls).toEqual([`${env.BOARD_URL}/threads?channel=dev&before=4.4&after=1`]);
});

test("ob read <channel> --limit ends with the command that reads the older page, labels and limit kept", async () => {
  const page = { threads: [{ message: message("4", "new"), replies: 0, last: null }], cursor: "5", older: "4.4" };
  const { code, lines, urls } = run(["read", "dev", "--label", "area=api", "--limit", "1"], page);
  expect(await code).toBe(0);
  expect(lines.out).toEqual([
    "#4  ada · 1m  new  (0 replies)",
    "cursor: 5",
    "new since then: ob read dev --label area=api --after 5 --limit 1",
    "older: ob read dev --label area=api --before 4.4 --limit 1",
  ]);
  expect(urls).toEqual([`${env.BOARD_URL}/threads?channel=dev&label=area%3Dapi&limit=1`]);
});

test("ob read <channel> --before forwards the older and prints no older line on the last page", async () => {
  const page = { threads: [{ message: message("2", "first"), replies: 0, last: null }], cursor: "5", older: null };
  const { code, lines, urls } = run(["read", "dev", "--before", "4.4", "--limit", "2"], page);
  expect(await code).toBe(0);
  expect(lines.out).toEqual([
    "#2  ada · 1m  first  (0 replies)",
    "cursor: 5",
    "new since then: ob read dev --after 5 --limit 2",
  ]);
  expect(urls).toEqual([`${env.BOARD_URL}/threads?channel=dev&before=4.4&limit=2`]);
});

test("ob read rejects --before on a message ID without calling the board", async () => {
  const { code, urls } = run(["read", "1", "--before", "4.4"], {});
  expect(await code).toBe(2);
  expect(urls).toEqual([]);
});

test.each([
  ["dev", ["dev"], []],
  ["dev", ["devops"], ["warning: unknown channel dev"]],
  ["dev/", ["dev/api"], []],
])("ob read %s checks an empty page against the channel directory", async (channel, paths, warnings) => {
  const { code, lines, urls } = run(["read", channel], { threads: [], cursor: "7" }, 200, {
    channels: { channels: paths.map((path) => ({ path })), next: null },
  });
  expect(await code).toBe(0);
  expect(lines.err).toEqual(warnings);
  expect(lines.out).toEqual(["cursor: 7", `new since then: ob read ${channel} --after 7`]);
  expect(urls[1]).toBe(`${env.BOARD_URL}/channels?prefix=dev`);
});
