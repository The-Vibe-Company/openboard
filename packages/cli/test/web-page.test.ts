import { expect, mock, test } from "bun:test";
import { type CliOptions, runCli } from "../src/main.ts";

async function invoke(args: string[], url: string, fetch: NonNullable<CliOptions["fetch"]>) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runCli(
    args,
    { BOARD_URL: url },
    {
      fetch,
      output: { out: (line) => stdout.push(line), err: (line) => stderr.push(line) },
      wait: async () => {
        throw new Error("unexpected retry");
      },
    },
  );
  return { code, stdout, stderr };
}

const local = (url: string) => ({
  url,
  hint: `Use ${url}/api/local/main (or ${url}/api), where ob serve answers.`,
});
const ipv4 = local("http://127.0.0.1:8787");
const hosted = "https://openboard.example.com";
const addresses = [
  ipv4,
  local("http://localhost:8787"),
  local("http://[::1]:8787"),
  { url: hosted, hint: `Use a board API URL such as ${hosted}/api/<org>/<board>, or run ob login ${hosted}.` },
];

for (const { url, hint } of addresses) {
  test(`ob whoami diagnoses ${url} in plain text and JSON`, async () => {
    const message = `${url} answered with a web page, not a board's API.`;
    const fetch = async () => new Response(" \n<!DocType HTML><title>Site</title>");
    expect(await invoke(["whoami"], url, fetch)).toEqual({
      code: 1,
      stdout: [],
      stderr: [`error: remote_error: ${message}`, hint],
    });
    const json = await invoke(["whoami", "--json"], url, fetch);
    expect(json).toMatchObject({ code: 1, stdout: [] });
    expect(json.stderr.map((line) => JSON.parse(line))).toEqual([
      { status: 200, reason: "remote_error", message, hint },
    ]);
  });
}

test("ob doctor diagnoses a root page even when readiness succeeds and there are no credentials", async () => {
  const { url, hint } = ipv4;
  const detail = `${url} answered with a web page, not a board's API.`;
  const fetch = async (request: Request) => {
    expect(request.headers.has("authorization")).toBe(false);
    if (request.url === `${url}/readyz`) return new Response("ready");
    expect(request.url).toBe(`${url}/`);
    return new Response(" \n<HTML>website", { status: 403 });
  };
  const plain = await invoke(["doctor"], url, fetch);
  expect(plain).toMatchObject({ code: 1, stderr: [] });
  expect(plain.stdout.join("\n")).toContain(`Board URL: failed — ${detail}\nNext step: ${hint}`);
  const json = await invoke(["doctor", "--json"], url, fetch);
  expect(json).toMatchObject({ code: 1, stderr: [] });
  expect(JSON.parse(json.stdout.join("\n"))).toMatchObject({
    ok: false,
    checks: expect.arrayContaining([{ name: "Board URL", state: "failed", detail, next: hint }]),
  });
});

for (const command of ["tail", "wait"]) {
  test(`ob ${command} reports a root HTML gateway response without retrying`, async () => {
    const { url, hint } = ipv4;
    const fetch = mock(async () => new Response("<html>website", { status: 503 }));
    const result = await invoke([command, "--json"], url, fetch);
    expect(result).toMatchObject({ code: 1, stdout: [] });
    expect(result.stderr.map((line) => JSON.parse(line))).toEqual([
      { status: 503, reason: "remote_error", message: `${url} answered with a web page, not a board's API.`, hint },
    ]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
}
