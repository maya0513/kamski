import { withMutatedHeaders } from "./queued-cookies.ts";

export interface RequestSnapshot {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
  readonly requestId: string;
}

export interface ResponseSnapshot {
  readonly status: number;
  readonly headers: Headers;
  readonly durationMs: number;
}

export const REQUEST_ID_HEADER = "x-request-id";

export interface DispatchHooks<Ctx = unknown> {
  onRequest?(request: RequestSnapshot, ctx: Ctx): void;
  onResponse?(response: ResponseSnapshot, request: RequestSnapshot, ctx: Ctx): void;
  onError?(error: unknown, request: RequestSnapshot, ctx: Ctx): void;
}

export function hasHookCallbacks(hooks: DispatchHooks): boolean {
  return (
    hooks.onRequest !== undefined || hooks.onResponse !== undefined || hooks.onError !== undefined
  );
}

const SENSITIVE_HEADERS = new Set([
  "authorization",
  "cookie",
  "proxy-authorization",
  "set-cookie",
  "x-api-key",
  "x-csrf-token",
]);

function maskedHeaders(source: Headers): Headers {
  const headers = new Headers();
  for (const [name, value] of source) {
    headers.set(name, SENSITIVE_HEADERS.has(name) ? "[redacted]" : value);
  }
  return headers;
}

const SENSITIVE_QUERY_KEY = /token|secret|password|key|auth|session/iu;

function maskedUrl(raw: string, parsed: URL | undefined): string {
  let url = parsed;
  if (url === undefined) {
    try {
      url = new URL(raw);
    } catch {
      return raw;
    }
  }
  const hasUserInfo = url.username !== "" || url.password !== "";
  let hasSensitiveKey = false;
  if (url.search !== "") {
    for (const key of url.searchParams.keys()) {
      if (SENSITIVE_QUERY_KEY.test(key)) {
        hasSensitiveKey = true;
        break;
      }
    }
  }
  if (!hasUserInfo && !hasSensitiveKey) {
    return raw;
  }
  const masked = new URL(raw);
  masked.username = "";
  masked.password = "";
  for (const key of masked.searchParams.keys()) {
    if (SENSITIVE_QUERY_KEY.test(key)) {
      masked.searchParams.set(key, "[redacted]");
    }
  }
  return masked.toString();
}

const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;
const snapshots = new WeakMap<Request, RequestSnapshot>();
const startedAt = new WeakMap<RequestSnapshot, number>();

export function requestSnapshot(request: Request, parsedUrl?: URL): RequestSnapshot {
  const existing = snapshots.get(request);
  if (existing !== undefined) {
    return existing;
  }
  const incoming = request.headers.get(REQUEST_ID_HEADER),
    requestId = incoming !== null && REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID(),
    headers = maskedHeaders(request.headers);
  headers.set(REQUEST_ID_HEADER, requestId);
  const snapshot = Object.freeze({
    headers,
    method: request.method,
    requestId,
    url: maskedUrl(request.url, parsedUrl),
  });
  snapshots.set(request, snapshot);
  startedAt.set(snapshot, performance.now());
  return snapshot;
}

export interface SnapshotState {
  request: Request;
  snapshot: RequestSnapshot | null;
  url?: URL;
}

export function snapshotOf(state: SnapshotState): RequestSnapshot {
  state.snapshot ??= requestSnapshot(state.request, state.url);
  return state.snapshot;
}

export function responseSnapshot(response: Response, request?: RequestSnapshot): ResponseSnapshot {
  const start = request === undefined ? undefined : startedAt.get(request);
  return Object.freeze({
    durationMs: start === undefined ? 0 : Math.max(0, performance.now() - start),
    headers: maskedHeaders(response.headers),
    status: response.status,
  });
}

export function applyRequestId(response: Response, snapshot: RequestSnapshot | null): Response {
  if (snapshot === null || response.headers.get(REQUEST_ID_HEADER) === snapshot.requestId) {
    return response;
  }
  return withMutatedHeaders(response, (headers) => {
    headers.set(REQUEST_ID_HEADER, snapshot.requestId);
  });
}

export interface RequestNotice {
  snapshot: RequestSnapshot;
  ctx: unknown;
}

export interface ResponseNotice extends RequestNotice {
  response: Response;
}

export interface ErrorNotice extends RequestNotice {
  error: unknown;
}

export function safely(call: () => void): boolean {
  try {
    call();
    return true;
  } catch {
    return false;
  }
}

export function notifyRequest(hooks: DispatchHooks, notice: RequestNotice): void {
  if (hooks.onRequest === undefined) {
    return;
  }
  safely(() => {
    hooks.onRequest?.(notice.snapshot, notice.ctx);
  });
}

export function notifyResponse(hooks: DispatchHooks, notice: ResponseNotice): void {
  if (hooks.onResponse === undefined) {
    return;
  }
  safely(() => {
    hooks.onResponse?.(
      responseSnapshot(notice.response, notice.snapshot),
      notice.snapshot,
      notice.ctx,
    );
  });
}

export function notifyError(hooks: DispatchHooks, notice: ErrorNotice): void {
  if (hooks.onError === undefined) {
    return;
  }
  safely(() => {
    hooks.onError?.(notice.error, notice.snapshot, notice.ctx);
  });
}
