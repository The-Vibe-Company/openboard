import { afterEach, expect, test } from "bun:test";
import { download, downloadOrgExport, getAvatar, getMetrics } from "@openboard/contract";
import { compressResponse, json, operationResponse } from "../src/http/respond.ts";
import { BOARD_URL, call, makeApp, OWNER, PUBLIC_URL } from "./support/app.ts";

let app: ReturnType<typeof makeApp>;
afterEach(() => app?.close());

function get(path: string, headers: Record<string, string> = {}) {
  return app.fetch(
    new Request(`${BOARD_URL}${path}`, { headers: { authorization: `Bearer ${OWNER.token}`, ...headers } }),
  );
}

async function post(body: Record<string, unknown>) {
  const response = await call(app, "POST", "/messages", body);
  expect(response.status).toBe(201);
  return ((await response.json()) as { message: { id: string } }).message.id;
}

test("compresses thread JSON across encodings with a shared weak ETag and exact byte lengths", async () => {
  app = makeApp();
  const id = await post({ channel: "dev", text: "café openboard ".repeat(250) });
  const path = `/messages/${id}`;
  const plain = await get(path, { "accept-encoding": "gzip;q=0" });
  const original = await plain.text();
  const length = Buffer.byteLength(original);
  const tag = plain.headers.get("etag") ?? "";
  expect(plain.status).toBe(200);
  expect(plain.headers.get("content-encoding")).toBeNull();
  expect(plain.headers.get("content-length")).toBe(String(length));
  expect(tag).toMatch(/^W\/"/);

  for (const [accept, encoding, format] of [
    ["gzip", "gzip", "gzip"],
    ["gzip;q=0.5, br;q=1", "br", "brotli"],
  ] as const) {
    const response = await get(path, { "accept-encoding": accept });
    const bytes = await response.bytes();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-encoding")).toBe(encoding);
    expect(response.headers.get("content-length")).toBe(String(bytes.byteLength));
    expect(response.headers.get("vary")).toBe(plain.headers.get("vary"));
    expect(response.headers.get("vary")).toContain("Accept-Encoding");
    expect(response.headers.get("etag")).toBe(tag);
    expect(bytes.byteLength).toBeLessThan(length * 0.25);
    const decompressed = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
    expect(await new Response(decompressed).text()).toBe(original);
  }
});

test("keeps validators stable across unrelated writes and invalidates on thread changes", async () => {
  app = makeApp();
  const id = await post({ channel: "dev", text: "Root" });
  const path = `/messages/${id}`;
  const before = await get(path);
  let tag = before.headers.get("etag") ?? "";
  const { cursor } = (await before.json()) as { cursor: string };
  await post({ channel: "unrelated", text: "A new head" });
  const after = await get(path);
  expect(((await after.json()) as { cursor: string }).cursor).not.toBe(cursor);
  expect(after.headers.get("etag")).toBe(tag);
  const cached = await get(path, { "accept-encoding": "gzip", "if-none-match": tag });
  expect(cached.status).toBe(304);
  expect(cached.headers.get("etag")).toBe(tag);
  expect(cached.headers.get("vary")).toBe(before.headers.get("vary"));
  expect(cached.headers.get("content-length")).toBeNull();
  expect(cached.headers.get("content-encoding")).toBeNull();
  expect(await cached.text()).toBe("");

  for (const [mutation, body] of [
    ["/messages", { re: id, text: "Reply" }],
    [`${path}/edit`, { text: "Edited root" }],
    [`${path}/labels`, { set: { status: "ready" } }],
    [`${path}/reactions`, { emoji: "eyes" }],
  ] as const) {
    expect((await call(app, "POST", mutation, body)).ok).toBe(true);
    const changed = await get(path, { "if-none-match": tag });
    expect(changed.status).toBe(200);
    expect(changed.headers.get("etag")).not.toBe(tag);
    tag = changed.headers.get("etag") ?? "";
  }
});

test("negotiates at the UTF-8 byte threshold and honors explicit exclusions", async () => {
  const request = (encoding: string) => new Request(BOARD_URL, { headers: { "accept-encoding": encoding } });
  const encodingOf = async (body: string, accept: string) =>
    (await compressResponse(json(body), request(accept))).headers.get("content-encoding");
  expect(await encodingOf("é".repeat(510) + "a", "gzip")).toBeNull();
  const exact = "é".repeat(511);
  expect(await encodingOf(exact, "gzip")).toBe("gzip");
  expect(await encodingOf(exact, "gzip;q=0, *;q=1")).toBe("br");
  expect(await encodingOf(exact, "gzip;q=0.5, identity")).toBeNull();

  for (const operation of [getAvatar, getMetrics]) {
    const original = exact.repeat(2);
    const response = await compressResponse(operationResponse(operation, original), request("gzip"));
    expect(response.headers.get("content-encoding")).toBe("gzip");
    const compressed = await response.arrayBuffer();
    expect(response.headers.get("content-length")).toBe(String(compressed.byteLength));
    expect(Buffer.from(Bun.gunzipSync(compressed)).toString()).toBe(original);
  }
});

test("leaves event streams, attachments and gzip exports unencoded", async () => {
  app = makeApp({ schedule: () => () => {} });
  const response = await get("/events?channel=dev", { accept: "text/event-stream", "accept-encoding": "gzip, br" });
  expect(response.headers.get("content-type")).toContain("text/event-stream");
  expect(response.headers.get("content-encoding")).toBeNull();
  expect(response.headers.get("content-length")).toBeNull();
  await response.body?.cancel();

  const request = new Request(BOARD_URL, { headers: { "accept-encoding": "gzip, br" } });
  const bytes = new Uint8Array(2048);
  const attachment = new Response(bytes, { headers: { "content-type": "application/octet-stream" } });
  expect(await compressResponse(operationResponse(download, attachment), request)).toBe(attachment);
  const archive = await compressResponse(operationResponse(downloadOrgExport, new Blob([bytes]).stream()), request);
  expect(archive.headers.get("content-type")).toBe("application/gzip");
  expect(archive.headers.get("content-encoding")).toBeNull();
  expect(await archive.bytes()).toEqual(bytes);
});

test("keeps large MCP tool results readable by the JSON-RPC adapter", async () => {
  app = makeApp();
  const text = "openboard ".repeat(200);
  const id = await post({ channel: "dev", text });
  const response = await app.fetch(
    new Request(`${PUBLIC_URL}/mcp/local/main`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${OWNER.token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "accept-encoding": "gzip, br",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "read_thread", arguments: { id } },
      }),
    }),
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ result: { structuredContent: { message: { id, text } } } });
});

test("keeps task claims with lease credentials unencoded", async () => {
  app = makeApp();
  const response = await app.fetch(
    new Request(`${BOARD_URL}/tasks`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${OWNER.token}`,
        "content-type": "application/json",
        "accept-encoding": "gzip",
      },
      body: JSON.stringify({ channel: "dev", text: "openboard ".repeat(200), claim: true }),
    }),
  );
  expect(response.status).toBe(201);
  expect(Number(response.headers.get("content-length"))).toBeGreaterThan(1024);
  expect(response.headers.get("content-encoding")).toBeNull();
  expect(await response.json()).toMatchObject({ claim: { token: expect.any(String) } });
});
