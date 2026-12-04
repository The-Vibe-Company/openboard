import { describe, expect, test } from "bun:test";
import * as H from "../src/components/ComposerHelpers.ts";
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
