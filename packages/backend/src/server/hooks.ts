export interface RequestSnapshot {
  readonly method: string;
  readonly url: string;
  readonly headers: Headers;
}

export interface ResponseSnapshot {
  readonly status: number;
  readonly headers: Headers;
}

export interface DispatchHooks {
  onRequest?(request: RequestSnapshot): void;
  onResponse?(response: ResponseSnapshot, request: RequestSnapshot): void;
  onError?(error: unknown, request: RequestSnapshot): void;
}

export function hasHookCallbacks(hooks: DispatchHooks): boolean {
  return (
    hooks.onRequest !== undefined || hooks.onResponse !== undefined || hooks.onError !== undefined
  );
}

export function requestSnapshot(request: Request): RequestSnapshot {
  return Object.freeze({
    headers: new Headers(request.headers),
    method: request.method,
    url: request.url,
  });
}

export function responseSnapshot(response: Response): ResponseSnapshot {
  return Object.freeze({ headers: new Headers(response.headers), status: response.status });
}

function safely(call: () => void): boolean {
  try {
    call();
    return true;
  } catch {
    return false;
  }
}

export function notifyRequest(hooks: DispatchHooks, snapshot: RequestSnapshot): void {
  safely(() => {
    hooks.onRequest?.(snapshot);
  });
}

export function notifyResponse(
  hooks: DispatchHooks,
  snapshot: RequestSnapshot,
  response: Response,
): void {
  safely(() => {
    hooks.onResponse?.(responseSnapshot(response), snapshot);
  });
}

export function notifyError(hooks: DispatchHooks, snapshot: RequestSnapshot, error: unknown): void {
  safely(() => {
    hooks.onError?.(error, snapshot);
  });
}
