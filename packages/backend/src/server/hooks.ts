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

function maskedUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.username = "";
    url.password = "";
    for (const key of url.searchParams.keys()) {
      if (/token|secret|password|key|auth|session/iu.test(key)) {
        url.searchParams.set(key, "[redacted]");
      }
    }
    return url.toString();
  } catch {
    return raw;
  }
}

export function requestSnapshot(request: Request): RequestSnapshot {
  return Object.freeze({
    headers: maskedHeaders(request.headers),
    method: request.method,
    url: maskedUrl(request.url),
  });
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
  safely(() => {
    hooks.onError?.(notice.error, notice.snapshot, notice.ctx);
  });
}
