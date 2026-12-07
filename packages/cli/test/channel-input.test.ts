import { expect, test } from "bun:test";
import { BoardError } from "@openboard/contract";
import { runCli } from "../src/main.ts";

test.each([
  { args: ["read", "Dev Ops"], path: "/threads?channel=Dev+Ops", next: ["ob", "read", "dev-ops"] },
  { args: ["post", "Dev Ops", "hi"], path: "/messages", next: ["ob", "post", "dev-ops", "hi"] },
])("ob $args prints the invalid channel and its corrected command", async ({ args, path, next }) => {
  const board = "http://127.0.0.1:8787/api/local/main";
  const lines: string[] = [];
  const message =
    "channel: use lowercase letters, digits, hyphens and underscores, with / between levels. Start each level with a letter or digit and keep the path within 2048 characters.";
  const fetch = async (request: Request) => {
    expect(request.url).toBe(board + path);
    const error = new BoardError("invalid_request", message, {
      reason: "invalid_channel",
      hint: "Retry with the corrected channel name.",
      next: [{ kind: "run", argv: next }],
    });
    return Response.json({ error: error.body() }, { status: 400 });
  };
  const code = await runCli(
    args,
    { BOARD_URL: board },
    {
      fetch,
      output: { out: (line) => lines.push(line), err: (line) => lines.push(line) },
    },
  );
  expect(code).toBe(1);
  expect(lines).toEqual([
    `error: invalid_request: ${message}`,
    "reason: invalid_channel",
    "Retry with the corrected channel name.",
    `next: ${next.join(" ")}`,
  ]);
});

test("ob tasks -- create lists the channel named create", async () => {
  const board = "http://127.0.0.1:8787/api/local/main";
  const fetch = async (request: Request) => {
    expect(request.url).toBe(`${board}/tasks?channel=create`);
    return Response.json({ tasks: [], cursor: "0" });
  };
  const code = await runCli(
    ["tasks", "--", "create"],
    { BOARD_URL: board },
    {
      fetch,
      output: { out: () => {}, err: () => {} },
    },
  );
  expect(code).toBe(0);
});

function numericBoard(paths: readonly string[]) {
  const board = "http://127.0.0.1:8787/api/local/main";
  const requests: string[] = [];
  const fetch = async (request: Request) => {
    const url = new URL(request.url);
    requests.push(`${request.method} ${url.pathname.slice("/api/local/main".length)}${url.search}`);
    if (url.pathname.endsWith("/channels")) {
      const channels = paths
        .filter((path) => path.startsWith(url.searchParams.get("prefix") ?? ""))
        .map((path) => ({ path, lastIndex: 1, messages: 1, threads: 1 }));
      return Response.json({ channels, cursor: "1", next: null });
    }
    const body = (await request.json()) as { channel: string; text?: string };
    expect(body).toEqual({ channel: body.channel, text: "hi" });
    const { channel } = body;
    const message = { id: "2", thread: "2", channel, text: "hi" };
    return Response.json({ message }, { status: 201 });
  };
  return { board, requests, fetch };
}

test("ob post <number> refuses a numeric channel that does not exist and points to --re", async () => {
  const { board, requests, fetch } = numericBoard([]);
  const lines: string[] = [];
  const output = { out: (line: string) => lines.push(line), err: (line: string) => lines.push(line) };
  expect(await runCli(["post", "28159", "hi"], { BOARD_URL: board }, { fetch, output })).toBe(1);
  expect(requests).toEqual(["GET /channels?prefix=28159&limit=1"]);
  expect(lines).toEqual([
    "error: invalid_request: no channel is named 28159, which looks like a message ID",
    "To reply to message 28159, use --re. To create a channel named 28159, add --create-channel.",
    "next: ob post --re 28159 hi",
  ]);
});

test.each([
  { paths: ["28159"], args: ["post", "28159", "hi"], lists: 1 },
  { paths: [], args: ["post", "28159", "hi", "--create-channel"], lists: 0 },
  { paths: [], args: ["post", "dev", "hi"], lists: 0 },
])("ob $args posts to an existing or explicitly created channel", async ({ paths, args, lists }) => {
  const { board, requests, fetch } = numericBoard(paths);
  const output = { out: () => {}, err: () => {} };
  expect(await runCli(args, { BOARD_URL: board }, { fetch, output })).toBe(0);
  expect(requests.filter((request) => request.startsWith("GET /channels"))).toHaveLength(lists);
  expect(requests.at(-1)).toBe("POST /messages");
});

test("ob channels delete <path> deletes the channel and prints it", async () => {
  const board = "http://127.0.0.1:8787/api/local/main";
  const lines: string[] = [];
  const fetch = async (request: Request) => {
    expect(`${request.method} ${request.url}`).toBe(`POST ${board}/x/channels/delete`);
    expect(await request.json()).toEqual({ path: "28159" });
    return Response.json({ path: "28159" });
  };
  const output = { out: (line: string) => lines.push(line), err: (line: string) => lines.push(line) };
  expect(await runCli(["channels", "delete", "28159"], { BOARD_URL: board }, { fetch, output })).toBe(0);
  expect(lines).toEqual(["deleted 28159"]);
});
