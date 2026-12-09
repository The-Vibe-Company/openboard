import type { UploadProgress } from "@the-vibe-company/openboard";

export const MAX_BYTES = 4 * 1024 * 1024;
export type Uploaded = { readonly id: string; readonly name: string; readonly size: number };
export type ComposerAttachment =
  | {
      readonly key: string;
      readonly name: string;
      readonly size: number;
      readonly uploading: true;
      readonly loaded: number;
      readonly total: number;
    }
  | (Uploaded & { readonly key: string; readonly uploading: false });

export type UploadRunner = (
  file: File,
  options: { name: string; type: string; signal: AbortSignal; onProgress: (progress: UploadProgress) => void },
) => Promise<Uploaded>;

export type UploadBatchCallbacks = {
  readonly isActive: () => boolean;
  readonly controllers: Map<string, AbortController>;
  readonly nextKey: () => string;
  readonly update: (fn: (cur: readonly ComposerAttachment[]) => ComposerAttachment[]) => void;
  readonly onUploaded: () => void;
  readonly onError: (error: Error | null) => void;
};

/** Compute a clamped 0..100 upload percentage, handling 0-byte files without NaN. */
export function uploadPercent(loaded: number, total: number): number {
  if (!Number.isFinite(loaded) || !Number.isFinite(total) || total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((loaded / total) * 100)));
}

/** Split selected files into uploadable files (<= MAX_BYTES) and an error for the first oversized file. */
export function partitionUploadFiles(selected: readonly File[]): { valid: File[]; error: Error | null } {
  const valid: File[] = [];
  let oversized: File | undefined;
  for (const file of selected) {
    if (file.size > MAX_BYTES) oversized ??= file;
    else valid.push(file);
  }
  return { valid, error: oversized ? new Error(`"${oversized.name}" exceeds the 4 MB upload limit.`) : null };
}

export const createUploadingAttachment = (key: string, file: Pick<File, "name" | "size">) =>
  ({ key, name: file.name, size: file.size, uploading: true, loaded: 0, total: file.size }) as const;

/** Apply a monotonic progress update to a single in-flight attachment. */
export function applyUploadProgress(
  list: readonly ComposerAttachment[],
  key: string,
  progress: UploadProgress,
): ComposerAttachment[] {
  let changed = false;
  const next = list.map((item) => {
    if (item.key !== key || !item.uploading) return item;
    const total = Number.isFinite(progress.total) && progress.total > 0 ? progress.total : item.total;
    const raw = Number.isFinite(progress.loaded) ? progress.loaded : item.loaded;
    const loaded = Math.max(item.loaded, total > 0 ? Math.min(raw, total) : 0);
    if (loaded === item.loaded && total === item.total) return item;
    changed = true;
    return { ...item, loaded, total };
  });
  return changed ? next : (list as ComposerAttachment[]);
}

/** Transition an in-flight attachment into a completed attachment in place. */
export function completeUpload(list: readonly ComposerAttachment[], key: string, uploaded: Uploaded) {
  return list.map((item) => (item.key === key ? { key, ...uploaded, uploading: false as const } : item));
}

export const removeAttachment = (list: readonly ComposerAttachment[], key: string) => list.filter((i) => i.key !== key);
export const readyAttachments = (list: readonly ComposerAttachment[]): Uploaded[] => list.filter((i) => !i.uploading);
export const hasUploadingAttachments = (list: readonly ComposerAttachment[]) => list.some((i) => i.uploading);

export function abortUpload(controllers: Map<string, AbortController>, key: string) {
  const controller = controllers.get(key);
  controllers.delete(key);
  controller?.abort();
}

export function abortAllUploads(controllers: Map<string, AbortController>) {
  for (const controller of controllers.values()) controller.abort();
  controllers.clear();
}

/** Start per-file uploads with immediate chips, monotonic progress, and isolated cancel/failure handling. */
export function startComposerUploads(
  selected: readonly File[],
  runUpload: UploadRunner,
  cb: UploadBatchCallbacks,
): Promise<void> {
  if (!selected.length) return Promise.resolve();
  const { valid, error } = partitionUploadFiles(selected);
  cb.onError(error);
  if (!valid.length) return Promise.resolve();
  const entries = valid.map((file) => {
    const key = cb.nextKey();
    const controller = new AbortController();
    cb.controllers.set(key, controller);
    return { key, file, controller, item: createUploadingAttachment(key, file) };
  });
  cb.update((cur) => [...cur, ...entries.map((entry) => entry.item)]);
  return Promise.all(
    entries.map(async ({ key, file, controller }) => {
      try {
        const uploaded = await runUpload(file, {
          name: file.name,
          type: file.type || "application/octet-stream",
          signal: controller.signal,
          onProgress: (progress) => {
            if (cb.isActive() && !controller.signal.aborted)
              cb.update((cur) => applyUploadProgress(cur, key, progress));
          },
        });
        if (!cb.isActive() || controller.signal.aborted) return;
        cb.update((cur) => completeUpload(cur, key, uploaded));
        cb.onUploaded();
      } catch (cause) {
        if (!cb.isActive() || controller.signal.aborted) return;
        cb.update((cur) => removeAttachment(cur, key));
        cb.onError(cause instanceof Error ? cause : new Error("Could not upload attachment."));
      } finally {
        cb.controllers.delete(key);
      }
    }),
  ).then(() => undefined);
}
