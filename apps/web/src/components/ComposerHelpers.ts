import { useQuery } from "@tanstack/react-query";
import { useLocation } from "@tanstack/react-router";
import type { ChangeEvent, ClipboardEvent, DragEvent, KeyboardEvent, RefObject } from "react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { channelsQuery } from "../api/board.ts";
import { browserClient } from "../api/client.ts";

export type Board = { org: string; board: string };
export type Uploaded = { id: string; name: string; size: number };

const MAX_BYTES = 4 * 1024 * 1024;
const IMG_EXT: Record<string, string> = { png: "png", jpeg: "jpg", webp: "webp", gif: "gif" };
const MARKERS: Record<string, string> = { b: "**", i: "_", e: "`" };

export const draftStorageKey = (b: Board | undefined, ch: string, re?: string) =>
  b ? `ob:draft:${b.org}/${b.board}:${re ? `t:${re}` : `c:${ch || "general"}`}` : null;

export function draftStorage(key: string | null, next?: string): string {
  if (!key) return "";
  try {
    if (next === undefined) return sessionStorage.getItem(key) ?? "";
    if (next) sessionStorage.setItem(key, next);
    else sessionStorage.removeItem(key);
  } catch {}
  return next ?? "";
}

export function applyMarkdownWrap(v: string, s: number, e: number, m: string) {
  const n = m.length;
  const sel = v.slice(s, e);
  if (s !== e && s >= n && v.slice(s - n, s) === m && v.slice(e, e + n) === m)
    return { value: v.slice(0, s - n) + sel + v.slice(e + n), selectionStart: s - n, selectionEnd: e - n };
  if (s !== e && sel.length >= n * 2 && sel.startsWith(m) && sel.endsWith(m))
    return { value: v.slice(0, s) + sel.slice(n, -n) + v.slice(e), selectionStart: s, selectionEnd: e - n * 2 };
  return { value: v.slice(0, s) + m + sel + m + v.slice(e), selectionStart: s + n, selectionEnd: e + n };
}

export function extractClipboardFiles(data: DataTransfer | null): File[] {
  if (!data) return [];
  const items = Array.from(data.items ?? []).flatMap((i) => (i.kind === "file" ? [i.getAsFile()] : []));
  const list = data.files.length ? Array.from(data.files) : items.filter((f): f is File => f !== null);
  return list.map((f, i) => {
    if (f.name) return f;
    const ext = IMG_EXT[f.type.replace(/^image\//, "")] ?? "bin";
    return new File([f], `pasted-${i + 1}.${ext}`, { type: f.type || "application/octet-stream" });
  });
}

export function onComposerKeyDown(
  e: KeyboardEvent<HTMLTextAreaElement>,
  set: (v: string) => void,
  onEdit?: () => void,
) {
  if (e.nativeEvent.isComposing || e.currentTarget.readOnly) return;
  const mod = e.metaKey || e.ctrlKey;
  const marker = mod && !e.altKey && !e.shiftKey ? MARKERS[e.key.toLowerCase()] : undefined;
  if (e.key === "Enter" && mod) {
    e.preventDefault();
    e.currentTarget.form?.requestSubmit();
  } else if (marker) {
    e.preventDefault();
    const el = e.currentTarget;
    const next = applyMarkdownWrap(el.value, el.selectionStart, el.selectionEnd, marker);
    flushSync(() => set(next.value));
    el.setSelectionRange(next.selectionStart, next.selectionEnd);
  } else if (e.key === "ArrowUp" && !mod && !e.shiftKey && !e.altKey && !e.currentTarget.value && onEdit) {
    e.preventDefault();
    onEdit();
  }
}

export function dropComposerFiles(
  event: DragEvent<HTMLFormElement>,
  pending: boolean,
  upload: (files: File[]) => Promise<void>,
) {
  if (!event.dataTransfer.files.length) return;
  event.preventDefault();
  if (!pending) void upload(Array.from(event.dataTransfer.files));
}

export function useComposerFiles(
  board: (Board & { csrf: string }) | undefined,
  clientId: RefObject<string | null>,
  setError: (e: Error | null) => void,
  pending: boolean,
) {
  const [files, setFiles] = useState<Uploaded[]>([]);
  const [count, setCount] = useState(0);
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  async function upload(selected: File[]) {
    if (!board || !selected.length) return;
    setCount((n) => n + 1);
    setError(null);
    try {
      const big = selected.find((f) => f.size > MAX_BYTES);
      if (big) throw new Error(`"${big.name}" exceeds the 4 MB upload limit.`);
      const c = browserClient(window.location.origin, board);
      const added = await Promise.all(
        selected.map((f) => c.upload(f, { name: f.name, type: f.type || "application/octet-stream" })),
      );
      setFiles((cur) => [...cur, ...added]);
      clientId.current = null;
    } catch (cause) {
      setError(cause instanceof Error ? cause : new Error("Could not upload attachment."));
    } finally {
      setCount((n) => Math.max(0, n - 1));
    }
  }
  const onDrag = (e: DragEvent<HTMLFormElement>) => {
    if (!board || (!Array.from(e.dataTransfer.types).includes("Files") && !e.dataTransfer.files.length)) return;
    e.preventDefault();
    if (pending) {
      e.dataTransfer.dropEffect = "none";
      return;
    }
    if (e.type === "dragenter") {
      depth.current += 1;
      setDragging(true);
    } else e.dataTransfer.dropEffect = "copy";
  };
  return {
    files,
    setFiles,
    dragging: dragging && !pending,
    uploading: count > 0,
    removeFile: (id: string) => {
      setFiles((cur) => cur.filter((f) => f.id !== id));
      clientId.current = null;
    },
    onFilesSelected: async (e: ChangeEvent<HTMLInputElement>) => {
      const list = Array.from(e.currentTarget.files ?? []);
      e.currentTarget.value = "";
      await upload(list);
    },
    onPaste: (e: ClipboardEvent<HTMLTextAreaElement>) => {
      const pasted = board ? extractClipboardFiles(e.clipboardData) : [];
      if (!pasted.length) return;
      if (!e.clipboardData.getData("text/plain")) e.preventDefault();
      void upload(pasted);
    },
    dragHandlers: {
      onDragEnter: onDrag,
      onDragOver: onDrag,
      onDragLeave: () => {
        if (depth.current > 0 && --depth.current === 0) setDragging(false);
      },
      onDrop: (e: DragEvent<HTMLFormElement>) => {
        depth.current = 0;
        setDragging(false);
        if (board) dropComposerFiles(e, pending, upload);
      },
    },
  };
}

export function draftChannel(channels: readonly { path: string }[], requested: string | null, parsed?: string) {
  return channels.find(({ path }) => path === requested || path === parsed)?.path ?? channels[0]?.path ?? "general";
}

export function useDraftText(board: Board | undefined, replyTo: string | undefined) {
  const { searchStr, search } = useLocation();
  const req = new URLSearchParams(searchStr).get("channel");
  const parsed = typeof search.channel === "string" ? search.channel : undefined;
  const { data: chans = [] } = useQuery({
    ...channelsQuery(board ?? { org: "", board: "" }),
    enabled: Boolean(board && !replyTo),
  });
  const channel = draftChannel(chans, req, parsed);
  const key = draftStorageKey(board, channel, replyTo);
  const [text, setText] = useState(() => draftStorage(key));
  const loaded = useRef(key);
  useEffect(() => {
    if (loaded.current !== key) {
      loaded.current = key;
      setText(draftStorage(key));
      return;
    }
    draftStorage(key, text);
  }, [key, text]);
  const clearDraft = () => {
    setText("");
    draftStorage(key, "");
  };
  return { channel, text, setText, clearDraft };
}
