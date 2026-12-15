import { expect, test } from "bun:test";
import { runCli } from "../src/main.ts";

const env = { BOARD_URL: "https://board.example/api/acme/main" };

async function run(args: string[], responses: (() => Response)[] = []) {
  const requests: string[] = [];
  const errors: string[] = [];
  const code = await runCli(args, env, {
    output: { out() {}, err: (line) => errors.push(line) },
    readStdin: () => '[{"text":"title"}]',
    async fetch(request) {
      requests.push(`${request.method} ${request.url.slice(env.BOARD_URL.length)}`);
      const respond = responses[requests.length - 1];
      if (!respond) throw new Error("unexpected request");
      return respond();
    },
  });
  return { code, requests, error: errors.join("\n") };
}

const lookup = (id: string) => `GET /channels?prefix=${id}&archived=include&limit=1`;
const listed =
  (...channels: { path: string; archivedAt?: string }[]) =>
  () =>
    Response.json({ channels, cursor: "0", next: null });
const found = () => Response.json({ message: { id: "28159", channel: "orchestrateur/remontees" } });
const posted = () => Response.json({ message: { id: "28160", text: "hi" } }, { status: 201 });

test.each(
  [
    ["post", "28159", "hi"],
    ["tasks", "create", "28159", "--file", "-"],
    ["tasks", "create", "28159", "--file", "-", "--single"],
  ].map((args) => ({ args })),
)("ob $args refuses a message ID as a new channel", async ({ args }) => {
  const { code, requests, error } = await run(args, [listed({ path: "28159/subchannel" }), found]);
  expect(code).toBe(2);
  expect(requests).toEqual([lookup("28159"), "GET /posts/28159"]);
  expect(error).toContain("28159 is an existing message ID in orchestrateur/remontees");
  expect(error).toContain("Refusing to auto-create numeric channel 28159");
  expect(error).toContain('ob reply 28159 "..."');
  expect(error).toContain("ob post --re 28159");
  expect(error).toContain("ob channels create 28159");
});

test("ob tasks create with a numeric ID and text refuses client-side before any network request", async () => {
  const { code, requests, error } = await run(["tasks", "create", "28159", "title"]);
  expect(code).toBe(2);
  expect(requests).toEqual([]);
  expect(error).toContain("text requires a new task thread; #28159 is an existing thread");
  expect(error).toContain("next: ob tasks create 28159");
});

test.each([404, 403, "offline", "empty"])("a %s post lookup still blocks creation", async (outcome) => {
  const { code, requests, error } = await run(
    ["post", "99999", "hi"],
    [
      listed(),
      () => {
        if (outcome === "offline") throw new TypeError("network unavailable");
        if (outcome === "empty") return Response.json({});
        return Response.json({ error: { code: "post_not_found", message: "missing" } }, { status: outcome });
      },
    ],
  );
  expect(code).toBe(2);
  expect(requests).toEqual([lookup("99999"), "GET /posts/99999"]);
  expect(error).toContain("99999 is purely numeric and does not exist as a channel");
  expect(error).toContain('ob reply 99999 "..."');
  expect(error).toContain("ob channels create 99999");
});

test("a hash-prefixed message ID is rejected without network requests", async () => {
  const { code, requests, error } = await run(["post", "#28159", "hi"]);
  expect(code).toBe(2);
  expect(requests).toEqual([]);
  expect(error).toContain('ob reply 28159 "..."');
});

test("an explicitly created numeric channel accepts posts", async () => {
  const channel = { path: "28159" };
  const created = await run(
    ["channels", "create", channel.path],
    [() => Response.json({ channel, created: true }, { status: 201 })],
  );
  expect(created.code).toBe(0);
  expect(created.requests).toEqual(["POST /channels"]);
  const result = await run(["post", channel.path, "hi"], [listed(channel), posted]);
  expect(result.code).toBe(0);
  expect(result.requests).toEqual([lookup("28159"), "POST /messages"]);
});

test("a numeric channel beyond the prefix limit is still recognized", async () => {
  const prefix = "1".repeat(501);
  const channel = `${prefix}2`;
  const { code, requests } = await run(
    ["post", channel, "hi"],
    [
      () => Response.json({ channels: [{ path: `${prefix}1` }], cursor: "0", next: `${prefix}1` }),
      listed({ path: channel }),
      posted,
    ],
  );
  expect(code).toBe(0);
  expect(requests).toEqual([
    `GET /channels?prefix=${prefix}&after=${prefix}&archived=include&limit=500`,
    `GET /channels?prefix=${prefix}&after=${prefix}1&archived=include&limit=500`,
    "POST /messages",
  ]);
});

test("a matching client ID with a different message ID uses generic guidance", async () => {
  const { code, error } = await run(["post", "99999", "hi"], [listed(), found]);
  expect(code).toBe(2);
  expect(error).toContain("99999 is purely numeric and does not exist as a channel");
});

test("an archived numeric channel surfaces the server's channel_archived error", async () => {
  const { code, requests, error } = await run(
    ["post", "28159", "hi"],
    [
      listed({ path: "28159", archivedAt: "2026-12-07T00:00:00Z" }),
      () => Response.json({ error: { code: "channel_archived", message: "Channel is archived" } }, { status: 409 }),
    ],
  );
  expect(code).toBe(1);
  expect(requests).toEqual([lookup("28159"), "POST /messages"]);
  expect(error).toContain("channel_archived");
});

test.each(["dev", "tenders/2026-onf", "2026-q4"])("posting to %s skips both lookups", async (channel) => {
  const { code, requests } = await run(["post", channel, "hi"], [posted]);
  expect(code).toBe(0);
  expect(requests).toEqual(["POST /messages"]);
});

test("an explicit --re skips both lookups", async () => {
  const { code, requests } = await run(["post", "--re", "28159", "hi"], [posted]);
  expect(code).toBe(0);
  expect(requests).toEqual(["POST /messages"]);
});
