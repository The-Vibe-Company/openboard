import { describe, expect, test } from "bun:test";
import * as H from "../src/components/ComposerHelpers.ts";
import * as U from "../src/components/composer-uploads.ts";
import { buildScheduleTiming, localDatetimeToIso, updateScheduleTiming } from "../src/components/SendLaterPopover.tsx";

describe("composer draft interactions", () => {
  test("clearing the repeat interval removes the max runs and permits a one-time send", () => {
    const recurring = { inDuration: "15m", atLocal: "", every: "1h", times: "3" };
    const cleared = updateScheduleTiming(recurring, "every", " ");
    expect(cleared.times).toBe("");
    expect(buildScheduleTiming(cleared)).toEqual({ in: "15m" });
  });

  test("drafts use the first visible channel if the URL names an unknown channel", () => {
    const channels = [{ path: "dev" }, { path: "ops" }, { path: "42" }];
    expect(H.draftChannel(channels, "missing")).toBe("dev");
    expect(H.draftChannel(channels, "ops")).toBe("ops");
    expect(H.draftChannel(channels, '"42"', "42")).toBe("42");
  });

  test("dropping a file while submitting prevents navigation and skips the upload", () => {
    let prevented = false;
    const file = new File(["notes"], "notes.txt");
    const uploaded: File[] = [];
    const upload = async (files: File[]) => {
      uploaded.push(...files);
    };
    const event = {
      preventDefault: () => {
        prevented = true;
      },
      dataTransfer: {
        files: [file],
      },
    } as unknown as Parameters<typeof H.dropComposerFiles>[0];
    H.dropComposerFiles(event, true, upload);
    expect(prevented).toBe(true);
    expect(uploaded).toEqual([]);
    H.dropComposerFiles(event, false, upload);
    expect(uploaded).toEqual([file]);
  });
});

describe("composer helpers", () => {
  test("applyMarkdownWrap wraps, unwraps, and handles collapsed carets", () => {
    const w = (v: string, s: number, e: number, m: string) => Object.values(H.applyMarkdownWrap(v, s, e, m));
    expect(w("hello world", 6, 11, "**")).toEqual(["hello **world**", 8, 13]);
    expect(w("hello **world**", 8, 13, "**")).toEqual(["hello world", 6, 11]);
    expect(w("hello _world_", 6, 13, "_")).toEqual(["hello world", 6, 11]);
    expect(w("run ", 4, 4, "`")).toEqual(["run ``", 5, 5]);
  });
  test("draftStorageKey and draftStorage scope and clear session drafts", () => {
    const m = new Map<string, string>();
    const value = {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => m.set(k, v),
      removeItem: (k: string) => m.delete(k),
    };
    Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value });
    const b = { org: "acme", board: "main" };
    const k = H.draftStorageKey(b, "dev");
    expect(k).toBe("ob:draft:acme/main:c:dev");
    expect(H.draftStorageKey(b, "dev", "42")).toBe("ob:draft:acme/main:t:42");
    expect(H.draftStorageKey(b, "")).toBe("ob:draft:acme/main:c:general");
    H.draftStorage(k, "unsent");
    expect(H.draftStorage(k)).toBe("unsent");
    H.draftStorage(k, "");
    expect([H.draftStorage(k), m.size]).toEqual(["", 0]);
  });
  test("extractClipboardFiles preserves names and synthesizes screenshot names", () => {
    const named = new File(["ok"], "notes.jpg", { type: "image/jpeg" });
    const shot = new File(["png"], "", { type: "image/png" });
    expect(H.extractClipboardFiles(null)).toEqual([]);
    const out = H.extractClipboardFiles({ files: [named, shot], items: [] } as unknown as DataTransfer);
    expect(out.map((f) => `${f.name}:${f.type}`)).toEqual(["notes.jpg:image/jpeg", "pasted-2.png:image/png"]);
    const dt = { files: [], items: [{ kind: "file", getAsFile: () => shot }] } as unknown as DataTransfer;
    expect(H.extractClipboardFiles(dt)[0]?.name).toBe("pasted-1.png");
  });
  test("buildScheduleTiming handles in, at ISO conversion, repeat, and errors", () => {
    expect(localDatetimeToIso("2030-05-01T12:30:00Z")).toBe("2030-05-01T12:30:00.000Z");
    expect(localDatetimeToIso("bad")).toBeNull();
    const t = (inDuration: string, atLocal = "", every = "", times = "") =>
      buildScheduleTiming({ inDuration, atLocal, every, times });
    expect(t("15m", "", "1h", "3")).toEqual({ in: "15m", every: "1h", times: 3 });
    expect(t("15m", "2030-05-01T12:30:00Z")).toEqual({ at: "2030-05-01T12:30:00.000Z" });
    expect(t("15m", "", "", "2")).toEqual({ in: "15m" });
    expect(t("15m", "", " ", "invalid")).toEqual({ in: "15m" });
    expect(() => t("15m", "", "1h", "0")).toThrow("positive");
    expect(() => t("")).toThrow("Enter a delay");
  });
});

function createUploadHarness() {
  const s = { list: [] as U.ComposerAttachment[], active: true, seq: 0, uploaded: 0, errors: [] as (Error | null)[] };
  const controllers = new Map<string, AbortController>();
  const callbacks: U.UploadBatchCallbacks = {
    isActive: () => s.active,
    controllers,
    nextKey: () => `upload-${++s.seq}`,
    update: (fn) => {
      s.list = fn(s.list);
    },
    onUploaded: () => {
      s.uploaded += 1;
    },
    onError: (err) => {
      s.errors.push(err);
    },
  };
  return {
    s,
    callbacks,
    controllers,
    unmount() {
      s.active = false;
      U.abortAllUploads(controllers);
    },
  };
}

describe("composer upload progress", () => {
  test("preserves D39 4 MB limit, 0-byte safety, and monotonic progress", () => {
    expect(U.MAX_BYTES).toBe(4 * 1024 * 1024);
    const exact = new File([new Uint8Array(U.MAX_BYTES)], "exact.bin");
    const over = new File([new Uint8Array(U.MAX_BYTES + 1)], "huge.bin");
    expect(U.partitionUploadFiles([exact, over])).toEqual({
      valid: [exact],
      error: new Error('"huge.bin" exceeds the 4 MB upload limit.'),
    });
    expect([
      U.uploadPercent(0, 0),
      U.uploadPercent(50, 200),
      U.uploadPercent(300, 200),
      U.uploadPercent(Number.NaN, 100),
    ]).toEqual([0, 25, 100, 0]);
    let list: U.ComposerAttachment[] = [
      U.createUploadingAttachment("k1", { name: "a.bin", size: 100 }),
      U.createUploadingAttachment("k2", { name: "empty.txt", size: 0 }),
    ];
    list = U.applyUploadProgress(list, "k1", { loaded: 40, total: 100 });
    list = U.applyUploadProgress(list, "k1", { loaded: 20, total: 100 });
    list = U.applyUploadProgress(list, "k2", { loaded: 0, total: 0 });
    expect(list[0]).toMatchObject({ key: "k1", uploading: true, loaded: 40, total: 100 });
    expect(list[1]).toMatchObject({ key: "k2", uploading: true, loaded: 0, total: 0 });
  });

  test("tracks per-file progress, preserves order, and transitions on completion", async () => {
    const { s, callbacks } = createUploadHarness();
    const first = Promise.withResolvers<U.Uploaded>();
    const second = Promise.withResolvers<U.Uploaded>();
    const progress = new Map<string, (p: { loaded: number; total: number }) => void>();
    const run: U.UploadRunner = (file, opts) => {
      progress.set(file.name, opts.onProgress);
      return file.name === "a.txt" ? first.promise : second.promise;
    };
    const done = U.startComposerUploads(
      [new File(["hello world"], "a.txt"), new File([], "empty.txt")],
      run,
      callbacks,
    );
    expect(U.hasUploadingAttachments(s.list)).toBe(true);
    expect(s.list.map((x) => `${x.key}:${x.name}:${x.uploading}`)).toEqual([
      "upload-1:a.txt:true",
      "upload-2:empty.txt:true",
    ]);
    progress.get("a.txt")?.({ loaded: 5, total: 11 });
    expect(s.list[0]).toMatchObject({ uploading: true, loaded: 5, total: 11 });
    second.resolve({ id: "att_2", name: "empty.txt", size: 0 });
    await Promise.resolve();
    await Promise.resolve();
    expect(U.hasUploadingAttachments(s.list)).toBe(true);
    expect(s.list.map((x) => `${x.key}:${x.uploading}`)).toEqual(["upload-1:true", "upload-2:false"]);
    first.resolve({ id: "att_1", name: "a.txt", size: 11 });
    await done;
    expect(U.hasUploadingAttachments(s.list)).toBe(false);
    expect(U.readyAttachments(s.list).map((x) => x.id)).toEqual(["att_1", "att_2"]);
    expect([s.uploaded, s.errors]).toEqual([2, [null]]);
  });
});

describe("composer upload cancellation and errors", () => {
  test("cancelling one in-flight upload aborts it without error and keeps siblings", async () => {
    const { s, callbacks, controllers } = createUploadHarness();
    const second = Promise.withResolvers<U.Uploaded>();
    let firstSignal: AbortSignal | undefined;
    const run: U.UploadRunner = (file, opts) => {
      if (file.name !== "cancel-me.txt") return second.promise;
      firstSignal = opts.signal;
      return new Promise((_, reject) =>
        opts.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))),
      );
    };
    const batch = U.startComposerUploads(
      [new File(["one"], "cancel-me.txt"), new File(["two"], "keep.txt")],
      run,
      callbacks,
    );
    U.abortUpload(controllers, "upload-1");
    callbacks.update((cur) => U.removeAttachment(cur, "upload-1"));
    expect(firstSignal?.aborted).toBe(true);
    expect(s.list.map((x) => x.name)).toEqual(["keep.txt"]);
    second.resolve({ id: "att_keep", name: "keep.txt", size: 3 });
    await batch;
    expect(s.list).toEqual([{ key: "upload-2", id: "att_keep", name: "keep.txt", size: 3, uploading: false }]);
    expect(s.errors).toEqual([null]);
  });

  test("non-abort failure removes only the failed chip and unmount aborts without late updates", async () => {
    const h = createUploadHarness();
    const run: U.UploadRunner = async (file) => {
      if (file.name === "bad.txt") throw new Error("Upload rejected");
      return { id: "att_ok", name: file.name, size: file.size };
    };
    await U.startComposerUploads([new File(["ok"], "good.txt"), new File(["nope"], "bad.txt")], run, h.callbacks);
    expect(h.s.list).toEqual([{ key: "upload-1", id: "att_ok", name: "good.txt", size: 2, uploading: false }]);
    expect(h.s.errors.at(-1)?.message).toBe("Upload rejected");

    const h2 = createUploadHarness();
    const signals: AbortSignal[] = [];
    const deferred = Promise.withResolvers<U.Uploaded>();
    const batch = U.startComposerUploads(
      [new File(["a"], "a.txt"), new File(["b"], "b.txt")],
      (_f, opts) => {
        signals.push(opts.signal);
        return deferred.promise;
      },
      h2.callbacks,
    );
    const snapshot = [...h2.s.list];
    h2.unmount();
    expect(signals.every((sig) => sig.aborted)).toBe(true);
    deferred.reject(new Error("late failure"));
    await batch;
    expect(h2.s.list).toEqual(snapshot);
    expect(h2.s.errors).toEqual([null]);
  });
});
