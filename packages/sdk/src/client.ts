import {
  type Attachment,
  ERRORS,
  type InputOf,
  isErrorCode,
  type NextStep,
  type Operation,
  type OutputOf,
  operations,
  PROFILE_HEADER,
  type postMessage,
  type receiveInboundEvent,
} from "@openboard/contract";
import { readCache } from "./cache.ts";
import { BoardError, ResponseError } from "./errors.ts";
import { addFacades } from "./facades.ts";
import { canReplay, isTransient, type RetryDeps, retryDelayMs, sleep } from "./retry.ts";
import { type UploadBytes, type UploadOptions, uploadWithXhr, waitForUpload } from "./upload.ts";
import { boardRoot, checkWebPagePrefix, mediaTypeOf, startsWithHtml, WebPageError } from "./web-page.ts";

type Contracted = (typeof operations)[number];

type PostInput = InputOf<typeof postMessage> & ({ text: string } | { attachments: [string, ...string[]] });
export type CallOptions = { readonly signal?: AbortSignal; readonly retry?: false };
type SignedCallOptions = CallOptions & {
  readonly signed: {
    readonly headers: NonNullable<RequestInit["headers"]>;
    readonly body: string | Uint8Array<ArrayBuffer> | ArrayBuffer | Blob;
  };
};

/** One method per contract operation: `client.postMessage({ channel, text })` (docs/codebase.md 4.2). */
export type Client = {
  readonly [Op in Contracted as Op["name"]]: Op["name"] extends "upload"
    ? (bytes: UploadBytes, options: UploadOptions & CallOptions) => Promise<Attachment>
    : Op["name"] extends "download"
      ? (id: string, options?: CallOptions) => Promise<Response>
      : (
          input: Op["name"] extends "postMessage" ? PostInput : InputOf<Op>,
          ...options: Op["name"] extends typeof receiveInboundEvent.name
            ? [options: SignedCallOptions]
            : [options?: CallOptions]
        ) => Promise<OutputOf<Op>>;
};

export type BoardClient = ReturnType<typeof addFacades>;

export interface ClientOptions {
  /** `BOARD_URL`: `http://127.0.0.1:8787/api/local/main`. */
  readonly url: string;
  readonly token?: string;
  /** CSRF value from the browser's session for writes. */
  readonly csrf?: string;
  /** `BOARD_PROFILE`: write as this profile of the token's principal, sent as `x-board-profile`. */
  readonly profile?: string;
  readonly fetch?: (request: Request) => Promise<Response>;
  readonly retry?: RetryDeps;
}

const fieldsOf = (schema: { properties: object } | undefined) => new Set(Object.keys(schema?.properties ?? {}));

/** The request an operation's flat input makes: path params in the path, query fields in the query, the rest in the body. */
export function requestOf(
  operation: Operation,
  input: Readonly<Record<string, unknown>>,
  options: ClientOptions,
  signal?: AbortSignal,
  signed?: SignedCallOptions["signed"],
  binary?: UploadOptions & { readonly bytes: UploadBytes },
) {
  const params = fieldsOf(operation.input.params);
  const query = fieldsOf(operation.input.query);
  const path = operation.route.path.replace(/:([A-Za-z]+)/g, (_, name: string) =>
    encodeURIComponent(String(input[name] ?? "")),
  );
  const platformMount = operation.scope === "org" || operation.scope === "account" ? "/api/x" : operation.route.mount;
  const url = platformMount
    ? new URL(platformMount + path, options.url)
    : new URL(`${options.url.replace(/\/+$/, "")}${path}`);
  if (operation.auth === "signature") {
    if (!signed) throw new TypeError("a signed operation requires headers and a raw body");
    return new Request(url, { method: operation.route.method, ...signed, signal });
  }
  const body: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(input)) {
    if (value === undefined || params.has(name)) continue;
    if (!query.has(name)) body[name] = value;
    else if (Array.isArray(value)) {
      for (const item of value) url.searchParams.append(name, String(item));
    } else url.searchParams.set(name, String(value));
  }
  const headers: Record<string, string> = { accept: operation.responseType ?? "application/json" };
  const token = options.token;
  if (
    token &&
    (!platformMount ||
      operation.auth === "operator" ||
      operation.orgPersonalToken !== undefined ||
      (operation.accountBearer && token.startsWith("obp_")))
  ) {
    headers.authorization = `Bearer ${token}`;
  }
  if (!platformMount && options.profile) headers[PROFILE_HEADER] = options.profile;
  if (operation.route.method !== "GET" && options.csrf) {
    headers["x-ob-csrf"] = options.csrf;
  }
  if (operation.input.binary) {
    if (!binary) throw new TypeError("a binary operation requires a byte body");
    headers["content-type"] = binary.type ?? "application/octet-stream";
    headers["x-board-filename"] = encodeURIComponent(binary.name);
    return new Request(url, { method: operation.route.method, headers, signal, body: binary.bytes });
  }
  if (!operation.input.body) return new Request(url, { method: operation.route.method, headers, signal });
  headers["content-type"] = "application/json";
  return new Request(url, { method: operation.route.method, headers, signal, body: JSON.stringify(body) });
}

function isNextStep(value: unknown): value is NextStep {
  if (typeof value !== "object" || value === null || !("kind" in value)) return false;
  switch (value.kind) {
    case "run":
      return (
        (!("description" in value) || typeof value.description === "string") &&
        "argv" in value &&
        Array.isArray(value.argv) &&
        value.argv.length > 0 &&
        value.argv.every((arg: unknown) => typeof arg === "string")
      );
    case "call":
      return "operation" in value && typeof value.operation === "string" && "input" in value;
    case "wait":
      return "seconds" in value && typeof value.seconds === "number" && value.seconds >= 0;
    case "read":
      return "url" in value && typeof value.url === "string";
    default:
      return false;
  }
}

function errorFields(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** The board's answer, or its error envelope thrown as a `BoardError`. */
export async function answerOf(
  response: Response,
  root: URL | undefined,
  responseType?: Operation["responseType"],
  now = Date.now,
  received?: (json: string) => void,
): Promise<unknown> {
  const mediaType = root || responseType !== undefined ? mediaTypeOf(response) : undefined;
  if (root && mediaType === "text/html") throw new WebPageError(response, now, root);
  if (response.ok && responseType !== undefined) {
    if (root) await checkWebPagePrefix(response, now, root);
    if (responseType === "application/octet-stream") return response;
    if (mediaType !== responseType)
      throw new ResponseError(response, now, "remote_error", `the board did not answer with ${responseType}`);
    if (responseType === "application/gzip") {
      if (!response.body) throw new ResponseError(response, now, "remote_error", "the board did not send an archive");
      return response.body;
    }
    return response.text();
  }
  const text = await response.text().catch((error: unknown) => {
    if (response.ok) throw error;
    throw new ResponseError(
      response,
      now,
      "remote_error",
      `could not read the board's HTTP ${response.status} response`,
    );
  });
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    if (root && startsWithHtml(text)) throw new WebPageError(response, now, root);
    throw new ResponseError(
      response,
      now,
      "remote_error",
      `the board answered ${response.status} with something that is not JSON`,
    );
  }
  if (response.ok) {
    received?.(text);
    return parsed;
  }
  const body = errorFields(errorFields(parsed).error);
  const code = typeof body.code === "string" && isErrorCode(body.code) ? body.code : "remote_error";
  const message = typeof body.message === "string" ? body.message : `the board answered ${response.status}`;
  const [first, second] = Array.isArray(body.next) ? body.next.slice(0, 2).filter(isNextStep) : [];
  throw new ResponseError(response, now, code, message, {
    ...(typeof body.hint === "string" ? { hint: body.hint } : {}),
    ...(typeof body.reason === "string" && ERRORS[code].reasons.includes(body.reason) ? { reason: body.reason } : {}),
    ...(first === undefined ? {} : { next: second === undefined ? [first] : [first, second] }),
  });
}

/** Sends the request; a board that does not answer is upstream's `unreachable`, not a transport exception. */
export async function reach(send: (request: Request) => Promise<Response>, request: Request): Promise<Response> {
  try {
    return await send(request);
  } catch (error) {
    request.signal.throwIfAborted();
    if (error instanceof BoardError) throw error;
    if (!(error instanceof TypeError || (error instanceof Error && "code" in error))) throw error;
    throw new BoardError("unreachable", `the board at ${new URL(request.url).origin} did not answer: ${error.message}`);
  }
}

function operationCaller(options: ClientOptions, send: NonNullable<ClientOptions["fetch"]>, root: URL | undefined) {
  const cache = readCache();
  const { now = Date.now, random = Math.random, sleep: pause = sleep } = options.retry ?? {};
  return async (
    operation: Operation,
    input: Readonly<Record<string, unknown>>,
    call?: CallOptions & Partial<SignedCallOptions>,
  ) => {
    const request = requestOf(operation, input, options, call?.signal, call?.signed);
    const session = typeof window !== "undefined" && !request.headers.has("authorization");
    const replayable = (!session || options.retry) && call?.retry !== false && canReplay(operation, input);
    const cacheable = !session && operation.scope === "board" && request.method === "GET" && !operation.responseType;
    for (let attempt = 0; ; attempt++) {
      const cached = cacheable ? cache.get(request.url) : undefined;
      const outgoing = replayable || cached ? request.clone() : request;
      if (cached) outgoing.headers.set("if-none-match", cached.tag);
      try {
        let response = await reach(send, outgoing);
        if (response.status === 304 && cached) {
          if (!response.redirected) return JSON.parse(cached.json);
          response = await reach(send, request.clone());
        }
        return await answerOf(
          response,
          root,
          operation.responseType,
          now,
          cacheable && !response.redirected ? (json) => cache.save(request.url, response, json) : undefined,
        );
      } catch (error) {
        if (
          !replayable ||
          attempt >= 2 ||
          request.signal.aborted ||
          !(error instanceof ResponseError) ||
          !isTransient(error)
        )
          throw error;
        const retryAfter = (error.retryAfter ?? 0) * 1000;
        if (retryAfter > 10_000) throw error;
        await pause(Math.max(retryDelayMs(attempt, random), retryAfter), request.signal);
        request.signal.throwIfAborted();
      }
    }
  };
}

/** Construct a typed client with an isolated conditional read cache. */
export function createClient({ url, token, csrf, profile, fetch: fetcher, retry }: ClientOptions): BoardClient {
  const root = boardRoot(url);
  const send = fetcher ?? ((request: Request) => fetch(request));
  const options = { url, token, csrf, profile, fetch: send, retry };
  const call = operationCaller(options, send, root);
  const methods = operations.map((operation) => {
    if ("binary" in operation.input)
      return [
        operation.name,
        async (bytes: UploadBytes, upload: UploadOptions & CallOptions) => {
          const { signal, onProgress } = upload;
          signal?.throwIfAborted();
          // Follow the caller's signal privately so its listeners cannot suppress cancellation.
          const source = signal && typeof AbortSignal.any === "function" ? AbortSignal.any([signal]) : signal;
          const request = requestOf(operation, {}, options, source, undefined, { bytes, ...upload });
          const requestSignal = signal && request.signal;
          const total = bytes instanceof Blob ? bytes.size : bytes.byteLength;
          const { attachment } = await waitForUpload(requestSignal, async () => {
            const response =
              onProgress && !fetcher && typeof XMLHttpRequest !== "undefined"
                ? await uploadWithXhr(request, bytes, total, onProgress, requestSignal)
                : await reach(send, request);
            return (await answerOf(response, root, undefined, options.retry?.now)) as { attachment: Attachment };
          });
          signal?.throwIfAborted();
          onProgress?.({ loaded: total, total });
          return attachment;
        },
      ];
    if (operation.responseType === "application/octet-stream")
      return [operation.name, async (id: string, request?: CallOptions) => call(operation, { id }, request)];
    return [
      operation.name,
      async (input: Readonly<Record<string, unknown>>, request?: CallOptions & Partial<SignedCallOptions>) =>
        call(operation, input, request),
    ];
  });
  return addFacades(Object.fromEntries(methods) as Client, options);
}
