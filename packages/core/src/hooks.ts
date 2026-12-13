export interface RequestSnapshot {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
}

export interface ResponseSnapshot {
  readonly status: number;
  readonly headers: Headers;
}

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

export function requestSnapshot(request: Request, parsedUrl?: URL): RequestSnapshot {
  return Object.freeze({
    headers: maskedHeaders(request.headers),
    method: request.method,
    url: maskedUrl(request.url, parsedUrl),
  });
}

export interface SnapshotState {
  request: Request;
  snapshot: RequestSnapshot | null;
  url: URL;
}

export function snapshotOf(state: SnapshotState): RequestSnapshot {
  state.snapshot ??= requestSnapshot(state.request, state.url);
  return state.snapshot;
}

export function responseSnapshot(response: Response): ResponseSnapshot {
  return Object.freeze({ headers: maskedHeaders(response.headers), status: response.status });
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

function safely(call: () => void): boolean {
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
    hooks.onResponse?.(responseSnapshot(notice.response), notice.snapshot, notice.ctx);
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
