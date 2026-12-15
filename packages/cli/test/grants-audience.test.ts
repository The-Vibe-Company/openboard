import { expect, test } from "bun:test";
import { runCli } from "../src/main.ts";

const BOARD_URL = "http://127.0.0.1:8787/api/local/main";
const ISSUER = "https://login.example.com/tenant/v2.0";
const oidc = (audience?: string) => ({
  kind: "oidc",
  issuer: ISSUER,
  claims: { sub: "app-1" },
  ...(audience && { audience }),
});

async function run(args: string[], respond: (request: Request) => Promise<Response>) {
  const out: string[] = [];
  const errors: string[] = [];
  const code = await runCli(
    args,
    { BOARD_URL },
    {
      fetch: respond,
      output: { out: (line) => out.push(line), err: (line) => errors.push(line) },
    },
  );
  return { code, out, errors };
}

test("grants create sends an OIDC audience and prints it after the issuer", async () => {
  const can = { "ci/": ["post"] };
  const result = await run(
    ["grants", "create", "--oidc", ISSUER, "--audience", "api://board", "--claim", "sub=app-1", "--can", "ci/=post"],
    async (request) => {
      expect(await request.json()).toEqual({ principals: [oidc("api://board")], can });
      return Response.json({ grant: { id: "g5", can } });
    },
  );
  expect(result).toEqual({
    code: 0,
    out: [`created g5  --oidc ${ISSUER} --audience api://board --claim sub=app-1  ci/=post`],
    errors: [],
  });
});

test("grants update adds and removes OIDC principals by audience", async () => {
  const result = await run(
    [
      "grants",
      "update",
      "g5",
      "--add-oidc",
      ISSUER,
      "--claim",
      "sub=app-1",
      "--audience",
      "api://board",
      "--remove-oidc",
      ISSUER,
      "--claim",
      "sub=app-1",
    ],
    async (request) => {
      expect(request.url).toBe(`${BOARD_URL}/grants/g5/update`);
      expect(await request.json()).toEqual({ add: [oidc("api://board")], remove: [oidc()] });
      return Response.json({ grant: { id: "g5", principals: [oidc("api://board")], can: {} } });
    },
  );
  expect(result.code).toBe(0);
  expect(result.out[0]).toContain(`--oidc ${ISSUER} --audience api://board --claim sub=app-1`);
});

test("grants explain passes an OIDC audience", async () => {
  const explanation = { channel: "ci/x", pattern: null, over: [], level: null, grants: [], capped: null, can: [] };
  const result = await run(
    ["grants", "explain", "ci/x", "--oidc", ISSUER, "--audience", "api://board", "--claim", "sub=app-1"],
    async (request) => {
      const query = new URL(request.url).searchParams;
      expect(Object.fromEntries(query)).toEqual({
        channel: "ci/x",
        oidc: ISSUER,
        claim: "sub=app-1",
        audience: "api://board",
      });
      return Response.json(explanation);
    },
  );
  expect(result).toEqual({ code: 0, out: [`Nothing lets ${ISSUER} into ci/x.`], errors: [] });
});

test.each([
  [["grants", "create", "--audience", "api://board", "--can", "ci/=post"], "--audience follows --oidc"],
  [["grants", "create", "--all-users", "--audience", "api://board", "--can", "ci/=post"], "--audience follows --oidc"],
  [["grants", "create", "--oidc", ISSUER, "--audience", "a", "--audience", "b", "--can", "ci/=post"], "one --audience"],
  [["grants", "create", "--oidc", ISSUER, "--audience", "", "--can", "ci/=post"], "--audience takes a value"],
  [["grants", "update", "g5", "--audience", "api://board"], "unknown option --audience"],
])("refuses a misplaced, repeated or empty --audience before sending a request: %p", async (args, message) => {
  const result = await run(args, async () => {
    throw new Error("unexpected request");
  });
  expect(result.code).toBe(2);
  expect(result.errors[0]).toContain(message);
});
