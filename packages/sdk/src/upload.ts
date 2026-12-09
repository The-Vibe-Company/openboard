import { BoardError } from "./errors.ts";

export type UploadBytes = Uint8Array<ArrayBuffer> | ArrayBuffer | Blob;
export type UploadProgress = { readonly loaded: number; readonly total: number };
export type UploadOptions = {
  readonly name: string;
  readonly type?: string;
  readonly onProgress?: (progress: UploadProgress) => void;
};

/** Bound the caller's wait even when a transport ignores the request's signal. */
export async function waitForUpload<T>(signal: AbortSignal | undefined, transfer: () => Promise<T>): Promise<T> {
  if (!signal) return transfer();
  signal.throwIfAborted();
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    // Register before the transport, including any capture listener it adds to the request signal.
    signal.addEventListener("abort", onAbort, { capture: true, once: true });
  });
  try {
    return await Promise.race([transfer(), aborted]);
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort, { capture: true });
  }
}

function parseXhrHeaders(raw: string): Headers {
  const headers = new Headers();
  for (const line of raw.split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator > 0) headers.append(line.slice(0, separator), line.slice(separator + 1).trim());
  }
  return headers;
}

function xhrResponse(xhr: XMLHttpRequest, url: string): Response {
  if (xhr.responseURL && xhr.responseURL !== url) {
    throw new BoardError("unreachable", `the board at ${new URL(url).origin} redirected the upload`);
  }
  // Fetch represents these HTTP responses with a null body, even when responseText is empty.
  const body = [204, 205, 304].includes(xhr.status) ? null : xhr.responseText;
  return new Response(body, {
    status: xhr.status,
    statusText: xhr.statusText,
    headers: parseXhrHeaders(xhr.getAllResponseHeaders()),
  });
}

export function uploadWithXhr(
  request: Request,
  bytes: UploadBytes,
  total: number,
  onProgress: NonNullable<UploadOptions["onProgress"]>,
  signal?: AbortSignal,
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const cleanup = () => {
      signal?.removeEventListener("abort", abort);
      xhr.upload.onprogress = null;
    };
    let lastLoaded = 0;
    xhr.upload.onprogress = ({ loaded }) => {
      if (signal?.aborted || !(loaded > lastLoaded && loaded < total)) return;
      lastLoaded = loaded;
      try {
        onProgress({ loaded, total });
      } catch (error) {
        reject(error);
        xhr.abort();
      }
    };
    xhr.onload = () => {
      try {
        resolve(xhrResponse(xhr, request.url));
      } catch (error) {
        reject(error);
      }
    };
    xhr.onerror = () => {
      reject(
        new BoardError("unreachable", `the board at ${new URL(request.url).origin} did not answer: network error`),
      );
    };
    xhr.onabort = () => reject(signal?.reason ?? new DOMException("The upload was aborted.", "AbortError"));
    xhr.onloadend = cleanup;
    xhr.open("POST", request.url);
    for (const [name, value] of request.headers) {
      if (name !== "content-length") xhr.setRequestHeader(name, value);
    }
    signal?.addEventListener("abort", abort, { once: true });
    try {
      xhr.send(bytes);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
