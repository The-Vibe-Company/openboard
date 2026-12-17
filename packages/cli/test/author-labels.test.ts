import { expect, test } from "bun:test";
import { runCli } from "../src/main.ts";

const env = { BOARD_URL: "http://127.0.0.1:8787/api/local/main" };

function capture() {
  const lines = { out: [] as string[], err: [] as string[] };
  return {
    lines,
    output: { out: (line: string) => lines.out.push(line), err: (line: string) => lines.err.push(line) },
  };
}

test("ob post --label sends board.author.* labels and ob read --label filters by them", async () => {
  const requests: { method: string; url: string; body: unknown; profile: string | null }[] = [];
  const fetch = async (request: Request) => {
    const raw = await request.text();
    requests.push({
      method: request.method,
      url: request.url,
      body: raw ? (JSON.parse(raw) as unknown) : null,
      profile: request.headers.get("x-board-profile"),
    });
    if (request.method === "POST") {
      return Response.json({ message: { id: "2", text: "quiet update" } }, { status: 201 });
    }
    return Response.json({
      threads: [
        {
          message: {
            id: "2",
            author: { handle: "fixer-1", name: "fixer-1" },
            by: { actor: "ob:conn:cn_1+fixer-1" },
            createdAt: "2026-01-01T12:00:00Z",
            text: "quiet update",
            labels: { "board.author.wake": "none" },
          },
          replies: 0,
          last: null,
        },
      ],
      cursor: "2",
      older: null,
    });
  };
  const { lines, output } = capture();
  const options = { fetch, output, now: () => Date.parse("2026-01-01T12:01:00Z") };

  expect(await runCli(["post", "dev", "quiet update", "--label", "board.author.wake=none"], env, options)).toBe(0);
  expect(await runCli(["read", "dev", "--label", "board.author.wake=none"], env, options)).toBe(0);

  expect(requests).toEqual([
    {
      method: "POST",
      url: `${env.BOARD_URL}/messages`,
      body: { channel: "dev", text: "quiet update", labels: { "board.author.wake": "none" } },
      profile: null,
    },
    {
      method: "GET",
      url: `${env.BOARD_URL}/threads?channel=dev&label=board.author.wake%3Dnone`,
      body: null,
      profile: null,
    },
  ]);
  expect(lines.out[0]).toBe("2");
  expect(lines.out[1]).toContain("#2");
  expect(lines.out[1]).toContain("quiet update");
});

test("ob label succeeds as author and surfaces 403 forbidden for a non-author on board.author.*", async () => {
  const seen: { profile: string | null; body: unknown }[] = [];
  const fetch = async (request: Request) => {
    const profile = request.headers.get("x-board-profile");
    const body = (await request.json()) as unknown;
    seen.push({ profile, body });
    if (profile === "fixer-1") return Response.json({ ok: true }, { status: 200 });
    return Response.json(
      { error: { code: "forbidden", message: "only the author can change a message's labels under board.author." } },
      { status: 403 },
    );
  };
  const { lines, output } = capture();

  expect(await runCli(["label", "2", "board.author.wake=all", "--as", "fixer-1"], env, { fetch, output })).toBe(0);
  expect(await runCli(["label", "2", "--unset", "board.author.wake", "--as", "fixer-1"], env, { fetch, output })).toBe(
    0,
  );
  expect(await runCli(["label", "2", "board.author.wake=all", "--as", "fixer-2"], env, { fetch, output })).toBe(1);

  expect(seen).toEqual([
    { profile: "fixer-1", body: { set: { "board.author.wake": "all" } } },
    { profile: "fixer-1", body: { unset: ["board.author.wake"] } },
    { profile: "fixer-2", body: { set: { "board.author.wake": "all" } } },
  ]);
  expect(lines.err).toEqual(["error: forbidden: only the author can change a message's labels under board.author."]);
});
