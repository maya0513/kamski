const registryKey = Symbol.for("kamski.queuedSetCookies");

type QueuedSetCookieHost = Record<symbol, WeakMap<Request, string[]> | undefined>;

export function queuedSetCookieRegistry(host: QueuedSetCookieHost): WeakMap<Request, string[]> {
  let registry = host[registryKey];
  if (registry === undefined) {
    registry = new WeakMap<Request, string[]>();
    host[registryKey] = registry;
  }
  return registry;
}

const queuedSetCookies = queuedSetCookieRegistry(globalThis);

export function queueResponseSetCookie(request: Request, setCookie: string): void {
  const queued = queuedSetCookies.get(request);
  if (queued === undefined) {
    queuedSetCookies.set(request, [setCookie]);
  } else {
    queued.push(setCookie);
  }
}

export function takeQueuedSetCookies(request: Request): readonly string[] {
  const queued = queuedSetCookies.get(request) ?? [];
  queuedSetCookies.delete(request);
  return queued;
}

export function applyQueuedSetCookies(request: Request, response: Response): Response {
  for (const setCookie of takeQueuedSetCookies(request)) {
    response.headers.append("set-cookie", setCookie);
  }
  return response;
}
