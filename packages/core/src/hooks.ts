import { withMutatedHeaders } from "./queued-cookies.ts";

export const REQUEST_ID_HEADER = "x-request-id";

export interface RequestSnapshot {
  readonly headers: Headers;
  readonly method: string;
  readonly requestId: string;
  readonly url: string;
}

export interface ResponseSnapshot {
  readonly durationMs: number;
  readonly headers: Headers;
  readonly requestId?: string | undefined;
  readonly status: number;
}

export interface AfterErrorInfo {
  route: string;
  spanId: string;
  traceId: string;
  transport: string;
}

export interface DispatchHooks<Ctx = unknown> {
  onAfterError?(error: unknown, snapshot: RequestSnapshot, ctx: Ctx, info: AfterErrorInfo): void;
  onError?(error: unknown, snapshot: RequestSnapshot, ctx: Ctx): void;
  onRequest?(snapshot: RequestSnapshot, ctx: Ctx): void;
  onResponse?(response: ResponseSnapshot, snapshot: RequestSnapshot, ctx: Ctx): void;
}

export interface SnapshotState {
  request: Request;
  snapshot: RequestSnapshot | null;
  url?: URL;
}

const SENSITIVE_HEADER =
  /^(?:authorization|cookie|proxy-authorization|set-cookie|x-api-key|x-csrf-token|api-key)$/u;
const SENSITIVE_QUERY = /(?:token|secret|password|api[-_]?key|session|authorization|credential)/iu;
const REQUEST_ID = /^[A-Za-z0-9._-]{1,128}$/u;

export function isSensitiveFieldKey(key: string): boolean {
  return SENSITIVE_HEADER.test(key.toLowerCase()) || SENSITIVE_QUERY.test(key);
}

const snapshots = new WeakMap<Request, RequestSnapshot>();
const startedAt = new WeakMap<RequestSnapshot, number>();

function maskedHeaders(headers: Headers): Headers {
  const masked = new Headers();
  for (const [name, value] of headers) {
    if (name !== "set-cookie") {
      masked.append(name, SENSITIVE_HEADER.test(name) ? "[redacted]" : value);
    }
  }
  if (headers.get("set-cookie") !== null) {
    masked.append("set-cookie", "[redacted]");
  }
  return masked;
}

function parseMaskedUrl(request: Request, parsed: URL | undefined): URL | null {
  try {
    return parsed === undefined ? new URL(request.url) : new URL(parsed.href);
  } catch {
    return null;
  }
}

function maskedUrl(request: Request, parsed: URL | undefined): string {
  const url = parseMaskedUrl(request, parsed);
  if (url === null) {
    return request.url;
  }
  const sensitiveKeys = [...url.searchParams.keys()].filter((key) => SENSITIVE_QUERY.test(key));
  if (url.username === "" && url.password === "" && sensitiveKeys.length === 0) {
    return parsed === undefined ? request.url : url.href;
  }
  url.username = "";
  url.password = "";
  for (const key of sensitiveKeys) {
    url.searchParams.set(key, "[redacted]");
  }
  return url.href;
}

export function requestSnapshot(request: Request, parsed?: URL): RequestSnapshot {
  const existing = snapshots.get(request);
  if (existing !== undefined) {
    return existing;
  }
  const incoming = request.headers.get(REQUEST_ID_HEADER);
  const requestId = incoming !== null && REQUEST_ID.test(incoming) ? incoming : crypto.randomUUID();
  const headers = maskedHeaders(request.headers);
  headers.set(REQUEST_ID_HEADER, requestId);
  const snapshot: RequestSnapshot = Object.freeze({
    headers,
    method: request.method,
    requestId,
    url: maskedUrl(request, parsed),
  });
  snapshots.set(request, snapshot);
  startedAt.set(snapshot, performance.now());
  return snapshot;
}

export function snapshotOf(state: SnapshotState): RequestSnapshot {
  state.snapshot ??= requestSnapshot(state.request, state.url);
  return state.snapshot;
}

export function responseSnapshot(response: Response, snapshot?: RequestSnapshot): ResponseSnapshot {
  const start = snapshot === undefined ? undefined : startedAt.get(snapshot);
  return Object.freeze({
    durationMs: start === undefined ? 0 : Math.max(0, performance.now() - start),
    headers: maskedHeaders(response.headers),
    requestId: snapshot?.requestId,
    status: response.status,
  });
}

export function applyRequestId(
  response: Response,
  snapshot: RequestSnapshot | null | undefined,
): Response {
  if (snapshot === null || snapshot === undefined) {
    return response;
  }
  if (response.headers.get(REQUEST_ID_HEADER) === snapshot.requestId) {
    return response;
  }
  return withMutatedHeaders(response, (headers) => {
    headers.set(REQUEST_ID_HEADER, snapshot.requestId);
  });
}

export function hasHookCallbacks(hooks: DispatchHooks<never>): boolean {
  return (
    hooks.onRequest !== undefined ||
    hooks.onResponse !== undefined ||
    hooks.onError !== undefined ||
    hooks.onAfterError !== undefined
  );
}

function safely(run: () => void): boolean {
  try {
    run();
    return true;
  } catch {
    return false;
  }
}

function contain(result: void | Promise<void>): void {
  const candidate: unknown = result;
  if (candidate instanceof Promise) {
    candidate.catch(() => null);
  }
}

export function notifyRequest<Ctx>(
  hooks: DispatchHooks<Ctx>,
  notice: { ctx: Ctx; snapshot: RequestSnapshot },
): void {
  safely(() => {
    contain(hooks.onRequest?.(notice.snapshot, notice.ctx));
  });
}

export function notifyResponse<Ctx>(
  hooks: DispatchHooks<Ctx>,
  notice: { ctx: Ctx; response: Response; snapshot: RequestSnapshot },
): void {
  safely(() => {
    contain(
      hooks.onResponse?.(
        responseSnapshot(notice.response, notice.snapshot),
        notice.snapshot,
        notice.ctx,
      ),
    );
  });
}

export function notifyError<Ctx>(
  hooks: DispatchHooks<Ctx>,
  notice: { ctx: Ctx; error: unknown; snapshot: RequestSnapshot },
): void {
  safely(() => {
    contain(hooks.onError?.(notice.error, notice.snapshot, notice.ctx));
  });
}

export function notifyAfterError<Ctx>(
  hooks: DispatchHooks<Ctx>,
  notice: { ctx: Ctx; error: unknown; info: AfterErrorInfo; snapshot: RequestSnapshot },
): void {
  safely(() => {
    contain(hooks.onAfterError?.(notice.error, notice.snapshot, notice.ctx, notice.info));
  });
}
