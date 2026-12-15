import { expect, test } from "bun:test";
import { BOARD_URL, call, makeApp, NOW } from "../support/app.ts";

const ISSUER = "https://login.example.com/tenant/v2.0";
const OTHER = "https://other.example.com";
const SUBJECT = "app-1";
const RSA = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
const keys = await crypto.subtle.generateKey(
  { ...RSA, modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) },
  true,
  ["sign", "verify"],
);
const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

async function token(aud: unknown, iss = ISSUER) {
  const claims = { iss, sub: SUBJECT, aud, exp: NOW / 1000 + 3600 };
  const signed = `${encode({ alg: "RS256", kid: "k1" })}.${encode(claims)}`;
  const signature = await crypto.subtle.sign(RSA, keys.privateKey, Buffer.from(signed));
  return `${signed}.${Buffer.from(signature).toString("base64url")}`;
}

/** Serves discovery and keys for both test issuers from their own origins. */
async function issuerFetch({ url }: Request) {
  const issuer = [ISSUER, OTHER].find((name) => url === `${name}/.well-known/openid-configuration`);
  if (issuer) return Response.json({ issuer, jwks_uri: `${new URL(issuer).origin}/keys` });
  return Response.json({ keys: [{ ...jwk, kid: "k1" }] });
}

type App = Pick<ReturnType<typeof makeApp>, "fetch">;
const app = () => makeApp({ schedule: () => () => {}, resolveHost: async () => ["8.8.8.8"], fetch: issuerFetch });
const post = (target: App, jwt: string, channel = "ci/nightly") =>
  target.fetch(
    new Request(`${BOARD_URL}/messages`, {
      method: "POST",
      headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" },
      body: JSON.stringify({ channel, text: "pipeline passed" }),
    }),
  );
const oidc = (audience?: string, sub = SUBJECT, issuer = ISSUER) => ({
  kind: "oidc",
  issuer,
  claims: { sub },
  ...(audience && { audience }),
});
async function grant(target: App, principals: object[], can: object = { "ci/": ["post"] }) {
  const response = await call(target, "POST", "/grants", { principals, can });
  expect(response.status).toBe(200);
  return ((await response.json()) as { grant: { id: string } }).grant.id;
}
async function status(response: Response, expected: number) {
  expect(response.status, await response.clone().text()).toBe(expected);
}

test("a custom-audience token authenticates only while a grant for its issuer names that audience", async () => {
  const server = app();
  try {
    await grant(server, [oidc()]);
    const custom = await token("api://board");
    await status(await post(server, custom), 401);
    const named = await grant(server, [oidc("api://board")]);
    await status(await post(server, custom), 201);
    await status(await post(server, await token("api://elsewhere")), 401);
    await status(await call(server, "POST", `/grants/${named}/revoke`, {}), 200);
    await status(await post(server, custom), 401);
    await status(await post(server, await token(BOARD_URL)), 201);
    await status(await post(server, await token([BOARD_URL, "api://elsewhere"])), 201);
  } finally {
    await server.close();
  }
});

test("a custom-audience token matches only grants naming its audience, for its own issuer", async () => {
  const server = app();
  try {
    await grant(server, [oidc(), oidc(undefined, SUBJECT, OTHER)]);
    await grant(server, [oidc("api://board", "someone-else")]);
    await status(await post(server, await token("api://board")), 403);
    await status(await post(server, await token("api://board", OTHER)), 401);
    await status(await post(server, await token(BOARD_URL, OTHER)), 201);
  } finally {
    await server.close();
  }
});

test("every distinct audience of a token is evaluated and more than sixteen are refused", async () => {
  const server = app();
  try {
    await grant(server, [oidc("api://board")]);
    const both = await token(["api://board", "api://audit"]);
    const repeated = await token([...Array.from({ length: 16 }, () => "api://board"), "api://audit"]);
    await status(await post(server, both), 201);
    await status(await post(server, repeated), 201);
    // A grant added after the token was minted still applies to its other audience.
    await grant(server, [oidc("api://audit")], { "ci/nightly": [] });
    await status(await post(server, both), 403);
    await status(await post(server, repeated), 403);
    await status(await post(server, both, "ci/weekly"), 201);
    const sixteen = Array.from({ length: 15 }, (_, at) => `api://extra-${at}`);
    await status(await post(server, await token(["api://board", ...sixteen], OTHER)), 401);
    await status(await post(server, await token(["api://board", ...sixteen], ISSUER)), 201);
    await status(await post(server, await token(["api://board", ...sixteen, "api://seventeenth"])), 401);
  } finally {
    await server.close();
  }
});

test("explain takes an audience for an OIDC subject only", async () => {
  const server = app();
  try {
    await grant(server, [oidc()], { "ci/": ["read"] });
    await grant(server, [oidc("api://board")], { "ci/": ["post"] });
    const query = `/grants/explain?channel=ci/x&oidc=${encodeURIComponent(ISSUER)}&claim=sub%3D${SUBJECT}`;
    const explain = async (path: string) => ((await (await call(server, "GET", path)).json()) as { can: string[] }).can;
    expect(await explain(query)).toEqual(["read", "post"]);
    expect(await explain(`${query}&audience=api%3A%2F%2Fboard`)).toEqual(["post"]);
    expect(await explain(`${query}&audience=api%3A%2F%2Fother`)).toEqual([]);
    const refused = await call(server, "GET", "/grants/explain?channel=ci/x&app=client-1&audience=api%3A%2F%2Fboard");
    expect(refused.status).toBe(400);
    expect(await refused.json()).toMatchObject({ error: { code: "invalid_request" } });
  } finally {
    await server.close();
  }
});

test("grant updates keep OIDC principals with and without an audience distinct", async () => {
  const server = app();
  try {
    const id = await grant(server, [oidc("api://board"), { kind: "all-users" }]);
    const update = (body: object) => call(server, "POST", `/grants/${id}/update`, body);
    const missing = await update({ remove: [oidc()] });
    expect(missing.status).toBe(400);
    expect(await missing.json()).toMatchObject({ error: { code: "not_in_grant" } });
    const added = await update({ add: [oidc()] });
    expect(await added.json()).toMatchObject({ grant: { principals: [oidc("api://board"), {}, oidc()] } });
    const removed = await update({ remove: [oidc("api://board")] });
    expect(await removed.json()).toMatchObject({ grant: { principals: [{ kind: "all-users" }, oidc()] } });
    const empty = await update({ add: [{ ...oidc(), audience: "" }] });
    expect(empty.status).toBe(400);
    const blank = await update({ add: [oidc(" ")] });
    expect(await blank.json()).toMatchObject({ error: { code: "invalid_grant" } });
  } finally {
    await server.close();
  }
});
