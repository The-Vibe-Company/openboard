import { expect, mock, test } from "bun:test";
import { ResponseError } from "../src/errors.ts";
import { type BoardEvent, createClient, openboard, tail } from "../src/index.ts";

const url = "http://127.0.0.1:8787";
const message = `${url} answered with a web page, not a board's API.`;
const hint = `Use ${url}/api/local/main (or ${url}/api), where ob serve answers.`;

test("root JSON operations diagnose HTML by media type without retrying a gateway status", async () => {
  const fetch = mock(
    async () => new Response("website", { status: 503, headers: { "content-type": "Text/HTML; charset=UTF-8" } }),
  );
  const sleep = mock(async () => {});
  const error = await createClient({ url, fetch, retry: { sleep } })
    .getMe({})
    .catch((error: unknown) => error);
  expect(error).toBeInstanceOf(ResponseError);
  expect(error).toMatchObject({ code: "remote_error", status: 503, message, hint });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(sleep).not.toHaveBeenCalled();
});

test("a board API URL preserves generic non-JSON error handling for HTML", async () => {
  const fetch = async () =>
    new Response("<html>bad gateway</html>", { status: 502, headers: { "content-type": "text/html" } });
  await expect(createClient({ url: `${url}/api/local/main`, fetch }).getMe({}, { retry: false })).rejects.toMatchObject(
    {
      code: "remote_error",
      status: 502,
      message: "the board answered 502 with something that is not JSON",
      hint: undefined,
    },
  );
});

test("root upload and download detect HTML that is labeled as text", async () => {
  const fetch = async () => new Response(" \n<!DOCTYPE HTML><title>Site</title>");
  const board = createClient({ url, fetch });
  await expect(board.upload(new Uint8Array(), { name: "sample" })).rejects.toMatchObject({ message, hint });
  await expect(board.download("1")).rejects.toMatchObject({ message, hint });
});

test("root downloads still return the original readable binary response", async () => {
  const response = new Response(new Uint8Array([0, 255]), { headers: { "content-type": "application/octet-stream" } });
  const result = await createClient({ url, fetch: async () => response }).download("1");
  expect(result).toBe(response);
  expect(new Uint8Array(await result.arrayBuffer())).toEqual(new Uint8Array([0, 255]));
});

test("tail reports an HTML response to an SSE request after establishing a cursor", async () => {
  const fetch = mock(async (request: Request) => {
    if (!request.headers.get("accept")?.includes("text/event-stream")) {
      return Response.json({ cursor: "1", events: [] });
    }
    return new Response(" \n<HtMl lang=en>website", { status: 502 });
  });
  const retryDelay = mock(async () => {
    throw new Error("unexpected retry");
  });
  await expect(tail({ url, fetch, retryDelay }).next()).rejects.toMatchObject({ message, hint });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(retryDelay).not.toHaveBeenCalled();
});

test("tail reports HTML after switching to long polling", async () => {
  const fetch = mock(async (request: Request) => {
    if (!new URL(request.url).searchParams.has("wait")) return Response.json({ cursor: "1", events: [] });
    return new Response("<html>website", { status: 504 });
  });
  await expect(tail({ url, after: "0", fetch }).next()).rejects.toMatchObject({ message, hint });
  expect(fetch).toHaveBeenCalledTimes(2);
});

test("root SSE remains readable after checking the body prefix", async () => {
  const event: BoardEvent = {
    cursor: "1",
    type: "watch.failed",
    createdAt: "2026-01-01T00:00:00.000Z",
    payload: { matched: "1", thread: "1", error: "fixture" },
  };
  const fetch = async () =>
    new Response(`event: board\ndata: ${JSON.stringify(event)}\n\n`, {
      headers: { "content-type": "text/event-stream" },
    });
  const stream = tail({ url, after: "0", fetch });
  try {
    expect(await stream.next()).toEqual({ done: false, value: event });
  } finally {
    await stream.return();
  }
});

test("wait reports root HTML from a long poll without retrying an unavailable status", async () => {
  const fetch = mock(async (request: Request) => {
    expect(Number(new URL(request.url).searchParams.get("wait"))).toBeGreaterThan(0);
    return new Response("<html>website", { status: 503 });
  });
  const sleep = mock(async () => {
    throw new Error("unexpected retry");
  });
  await expect(createClient({ url, fetch, retry: { sleep } }).wait({ after: "1" })).rejects.toMatchObject({
    message,
    hint,
  });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(sleep).not.toHaveBeenCalled();
});

test("tail detects an HTML prefix split across chunks even if labeled as SSE", async () => {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of [" \n<!Doc", "Type HtMl", "><title>Site</title>"]) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  const fetch = async () => new Response(body, { headers: { "content-type": "text/event-stream" } });
  await expect(tail({ url, after: "0", fetch }).next()).rejects.toMatchObject({ message, hint });
});

test("the SDK connection claim preserves the locally generated diagnostic", async () => {
  await expect(
    openboard({
      url,
      as: "reader",
      secret: "obc_fixture",
      fetch: async () => new Response("<html>website"),
    }),
  ).rejects.toMatchObject({ message, hint });
});
