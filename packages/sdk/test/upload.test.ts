import { expect, mock, test } from "bun:test";
import { ResponseError } from "../src/errors.ts";
import { BoardError, createClient, type UploadOptions, type UploadProgress, WebPageError } from "../src/index.ts";

const url = "https://board.example/api/acme/main";
const attachment = { id: "file_fixture", name: "build.log", type: "text/plain", size: 5 };
const stored = () => Response.json({ attachment }, { status: 201 });

test("a pre-aborted upload sends no request and reports no progress", async () => {
  const fetch = mock(async () => stored());
  const onProgress = mock(() => {});
  const client = createClient({ url, fetch });
  const reason = new Error("cancelled before upload");

  await expect(
    client.upload(new Blob(["hello"]), { name: "build.log", signal: AbortSignal.abort(reason), onProgress }),
  ).rejects.toBe(reason);
  expect(fetch).not.toHaveBeenCalled();
  expect(onProgress).not.toHaveBeenCalled();
});

test("abort rejects before a custom fetch returns even when abort listeners stop propagation", async () => {
  const controller = new AbortController();
  controller.signal.addEventListener("abort", (event) => event.stopImmediatePropagation());
  const response = Promise.withResolvers<Response>();
  const fetch = mock((request: Request) => {
    request.signal.addEventListener("abort", (event) => event.stopImmediatePropagation(), { capture: true });
    return response.promise;
  });
  const onProgress = mock(() => {});
  const client = createClient({ url, fetch });
  const reason = new Error("cancelled during upload");
  const pending = client.upload(new Blob(["hello"]), { name: "build.log", signal: controller.signal, onProgress });
  const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

  expect(fetch).toHaveBeenCalledTimes(1);
  controller.abort(reason);
  expect(fetch.mock.calls[0]?.[0].signal.reason).toBe(reason);
  await expect(Promise.race([pending, nextTurn()])).rejects.toBe(reason);
  expect(onProgress).not.toHaveBeenCalled();

  // Let the abandoned request and response parsing settle.
  response.resolve(stored());
  await nextTurn();
  expect(onProgress).not.toHaveBeenCalled();
});

test.each([0, 5])("fetch reports the stored byte count once for a %i-byte upload", async (total) => {
  const response = Promise.withResolvers<Response>();
  const onProgress = mock((_progress: UploadProgress) => {});
  const client = createClient({ url, fetch: () => response.promise });
  const pending = client.upload(new ArrayBuffer(total), { name: "build.log", onProgress });

  expect(onProgress).not.toHaveBeenCalled();
  const result = { ...attachment, size: total };
  response.resolve(Response.json({ attachment: result }, { status: 201 }));
  expect(await pending).toEqual(result);
  expect(onProgress.mock.calls).toEqual([[{ loaded: total, total }]]);
});

class UploadXhr {
  readonly upload: { onprogress?: ((event: { loaded: number; total: number }) => void) | null } = {};
  readonly headers = new Headers();
  method = "";
  url = "";
  body: Blob | ArrayBuffer | Uint8Array<ArrayBuffer> | undefined;
  status = 0;
  statusText = "";
  responseURL = "";
  responseText = "";
  responseHeaders = "";
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  onloadend?: () => void;

  open(method: string, url: string) {
    this.method = method;
    this.url = url;
  }

  setRequestHeader(name: string, value: string) {
    this.headers.append(name, value);
  }

  send(body: UploadXhr["body"]) {
    this.body = body;
  }

  getAllResponseHeaders() {
    return this.responseHeaders;
  }

  progress(loaded: number, total = 100) {
    this.upload.onprogress?.({ loaded, total });
  }

  respond(status: number, statusText: string, body: string, headers: string, url = this.url) {
    this.status = status;
    this.statusText = statusText;
    this.responseURL = url;
    this.responseText = body;
    this.responseHeaders = headers;
    this.onload?.();
    this.onloadend?.();
  }

  networkError() {
    this.onerror?.();
    this.onloadend?.();
  }

  abort = mock(() => {
    this.onabort?.();
    this.onloadend?.();
  });
}

function withXhr(run: (requests: readonly UploadXhr[]) => Promise<void>): () => Promise<void> {
  return async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "XMLHttpRequest");
    const requests: UploadXhr[] = [];
    class MockXhr extends UploadXhr {
      constructor() {
        super();
        requests.push(this);
      }
    }
    Object.defineProperty(globalThis, "XMLHttpRequest", { configurable: true, value: MockXhr });
    try {
      await run(requests);
    } finally {
      if (original) Object.defineProperty(globalThis, "XMLHttpRequest", original);
      else Reflect.deleteProperty(globalThis, "XMLHttpRequest");
    }
  };
}

function sent(requests: readonly UploadXhr[]): UploadXhr {
  expect(requests).toHaveLength(1);
  const [xhr] = requests;
  if (!xhr) throw new Error("upload did not create an XMLHttpRequest");
  return xhr;
}

test(
  "browser XHR posts the file and reports increasing progress below the actual size until the server answers",
  withXhr(async (requests) => {
    const controller = new AbortController();
    const client = createClient({ url, token: "fixture bearer", csrf: "fixture csrf", profile: "builder" });
    const bytes = new Blob(["hello"]);
    const onProgress = mock((_progress: UploadProgress) => {});
    const options: UploadOptions = { name: "build log.txt", type: "text/plain", onProgress };
    const pending = client.upload(bytes, { ...options, signal: controller.signal });
    const xhr = sent(requests);
    expect(xhr.method).toBe("POST");
    expect(xhr.url).toBe(`${url}/attachments`);
    expect(xhr.body).toBe(bytes);
    expect(Object.fromEntries(xhr.headers)).toEqual({
      accept: "application/json",
      authorization: "Bearer fixture bearer",
      "content-type": "text/plain",
      "x-board-filename": "build%20log.txt",
      "x-board-profile": "builder",
      "x-ob-csrf": "fixture csrf",
    });

    for (const loaded of [0, 2, 2, 1, 7, 4, 5]) xhr.progress(loaded);
    expect(onProgress.mock.calls).toEqual([[{ loaded: 2, total: 5 }], [{ loaded: 4, total: 5 }]]);

    xhr.respond(200, "OK", JSON.stringify({ attachment }), "Content-Type: application/json\r\n");
    expect(await pending).toEqual(attachment);
    expect(onProgress.mock.calls).toEqual([
      [{ loaded: 2, total: 5 }],
      [{ loaded: 4, total: 5 }],
      [{ loaded: 5, total: 5 }],
    ]);
    controller.abort();
    expect(xhr.abort).not.toHaveBeenCalled();
  }),
);

test(
  "an upload signal aborts the XHR and suppresses later progress",
  withXhr(async (requests) => {
    const controller = new AbortController();
    controller.signal.addEventListener("abort", (event) => event.stopImmediatePropagation());
    const onProgress = mock((_progress: UploadProgress) => {});
    const reason = new Error("browser upload cancelled");
    const pending = createClient({ url }).upload(new Uint8Array(5), {
      name: "build.log",
      signal: controller.signal,
      onProgress,
    });
    const xhr = sent(requests);
    const progress = xhr.upload.onprogress;
    xhr.progress(1);
    controller.abort(reason);
    // Simulate a progress event queued before cancellation.
    progress?.({ loaded: 3, total: 5 });

    await expect(pending).rejects.toBe(reason);
    expect(xhr.abort).toHaveBeenCalledTimes(1);
    expect(onProgress.mock.calls).toEqual([[{ loaded: 1, total: 5 }]]);
  }),
);

test(
  "an XHR abort without a signal rejects with AbortError",
  withXhr(async (requests) => {
    const pending = createClient({ url }).upload(new ArrayBuffer(5), { name: "build.log", onProgress() {} });
    sent(requests).abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  }),
);

test(
  "an XHR network error maps to an unreachable BoardError",
  withXhr(async (requests) => {
    const pending = createClient({ url }).upload(new ArrayBuffer(5), { name: "build.log", onProgress() {} });
    sent(requests).networkError();
    await expect(pending).rejects.toBeInstanceOf(BoardError);
    await expect(pending).rejects.toMatchObject({
      code: "unreachable",
      message: expect.stringContaining("board.example"),
    });
  }),
);

test(
  "an XHR HTTP error uses the board's error envelope and response headers",
  withXhr(async (requests) => {
    const onProgress = mock(() => {});
    const pending = createClient({ url }).upload(new ArrayBuffer(5), { name: "build.log", onProgress });
    const body = JSON.stringify({ error: { code: "too_large", message: "file exceeds the limit" } });
    sent(requests).respond(413, "Payload Too Large", body, "Content-Type: application/json\r\nRetry-After: 7\r\n");
    await expect(pending).rejects.toBeInstanceOf(ResponseError);
    await expect(pending).rejects.toMatchObject({
      code: "too_large",
      message: "file exceeds the limit",
      status: 413,
      retryAfter: 7,
    });
    expect(onProgress).not.toHaveBeenCalled();
  }),
);

test(
  "an XHR HTML response at the board site root becomes a WebPageError",
  withXhr(async (requests) => {
    const pending = createClient({ url: "https://board.example" }).upload(new ArrayBuffer(5), {
      name: "build.log",
      onProgress() {},
    });
    sent(requests).respond(404, "Not Found", "<html></html>", "Content-Type: text/html\r\n");
    await expect(pending).rejects.toBeInstanceOf(WebPageError);
    await expect(pending).rejects.toMatchObject({ status: 404 });
  }),
);

test(
  "XHR rejects a redirected response even when it reports success",
  withXhr(async (requests) => {
    const onProgress = mock(() => {});
    const pending = createClient({ url }).upload(new ArrayBuffer(5), { name: "build.log", onProgress });
    sent(requests).respond(
      200,
      "OK",
      JSON.stringify({ attachment }),
      "Content-Type: application/json\r\n",
      "https://other.example/attachments",
    );
    await expect(pending).rejects.toBeInstanceOf(BoardError);
    await expect(pending).rejects.toMatchObject({ code: "unreachable" });
    expect(onProgress).not.toHaveBeenCalled();
  }),
);

test(
  "a custom fetch bypasses XHR even in a browser with a progress callback",
  withXhr(async (requests) => {
    const fetch = mock(async () => stored());
    const onProgress = mock((_progress: UploadProgress) => {});
    const client = createClient({ url, fetch });
    expect(await client.upload(new Blob(["hello"]), { name: "build.log", onProgress })).toEqual(attachment);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(0);
    expect(onProgress.mock.calls).toEqual([[{ loaded: 5, total: 5 }]]);
  }),
);
