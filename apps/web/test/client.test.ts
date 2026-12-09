import { expect, test } from "bun:test";
import { browserClient, browserUploadClient } from "../src/api/client.ts";

test("browser writes use the current session proof and same-origin credentials", async () => {
  const calls: [string, string | null, RequestCredentials | undefined][] = [];
  const fake = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input);
    const { pathname } = new URL(request.url);
    calls.push([pathname, request.headers.get("x-ob-csrf"), init?.credentials]);
    return Response.json(pathname === "/api/x/session" ? { csrf: "fixture" } : {});
  };
  const client = browserClient("http://localhost:5173", { org: "acme", board: "main" }, fake);
  await client.postMessage({ channel: "dev", text: "hello" });
  expect(calls).toEqual([
    ["/api/x/session", null, "same-origin"],
    ["/api/acme/main/messages", "fixture", "same-origin"],
  ]);
});

test("browserUploadClient uses XMLHttpRequest so upload progress and abort work", async () => {
  const OriginalXhr = globalThis.XMLHttpRequest;
  const opened: { method: string; url: string; headers: Record<string, string>; aborted: boolean }[] = [];
  class FakeXhr {
    status = 201;
    statusText = "Created";
    responseURL = "";
    responseText = JSON.stringify({ attachment: { id: "att_1", name: "clip.txt", type: "text/plain", size: 10 } });
    upload: { onprogress: ((e: { loaded: number; total: number }) => void) | null } = { onprogress: null };
    onload?: () => void;
    onabort?: () => void;
    onloadend?: () => void;
    private rec = { method: "", url: "", headers: {} as Record<string, string>, aborted: false };
    open(method: string, url: string) {
      opened.push(Object.assign(this.rec, { method, url }));
      this.responseURL = url;
    }
    setRequestHeader(name: string, value: string) {
      this.rec.headers[name.toLowerCase()] = value;
    }
    getAllResponseHeaders = () => "content-type: application/json\r\n";
    send() {
      queueMicrotask(() => {
        if (this.rec.aborted) return;
        this.upload.onprogress?.({ loaded: 4, total: 10 });
        this.onload?.();
        this.onloadend?.();
      });
    }
    abort() {
      this.rec.aborted = true;
      this.onabort?.();
      this.onloadend?.();
    }
  }
  globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest;
  try {
    const client = browserUploadClient("http://localhost:5173", { org: "acme", board: "main", csrf: "csrf_tok" });
    const progress: { loaded: number; total: number }[] = [];
    const att = await client.upload(new Uint8Array(10), {
      name: "clip.txt",
      type: "text/plain",
      onProgress: (p) => progress.push(p),
    });
    expect(att).toEqual({ id: "att_1", name: "clip.txt", type: "text/plain", size: 10 });
    expect(progress).toEqual([
      { loaded: 4, total: 10 },
      { loaded: 10, total: 10 },
    ]);
    expect(opened[0]).toMatchObject({
      method: "POST",
      url: "http://localhost:5173/api/acme/main/attachments",
      headers: { "x-ob-csrf": "csrf_tok", "x-board-filename": "clip.txt" },
    });
    const ac = new AbortController();
    const pending = client.upload(new Uint8Array(10), { name: "cancel.txt", signal: ac.signal, onProgress: () => {} });
    ac.abort(new DOMException("cancelled", "AbortError"));
    await expect(pending).rejects.toThrow("cancelled");
    expect(opened[1]?.aborted).toBe(true);
  } finally {
    globalThis.XMLHttpRequest = OriginalXhr;
  }
});
