const registryKey = Symbol.for("kamski.queuedSetCookies");

type QueuedSetCookieHost = Record<symbol, WeakMap<Request, string[]> | undefined>;

function queuedSetCookieRegistry(host: QueuedSetCookieHost): WeakMap<Request, string[]> {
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

const NO_QUEUED: readonly string[] = Object.freeze([]);

export function takeQueuedSetCookies(request: Request): readonly string[] {
  const queued = queuedSetCookies.get(request);
  if (queued === undefined) {
    return NO_QUEUED;
  }
  queuedSetCookies.delete(request);
  return queued;
}

export function applyQueuedSetCookies(request: Request, response: Response): Response {
  const queued = takeQueuedSetCookies(request);
  if (queued.length === 0) {
    return response;
  }
  try {
    for (const setCookie of queued) {
      response.headers.append("set-cookie", setCookie);
    }
    return response;
  } catch {
    const headers = new Headers(response.headers);
    const existing = response.headers.getSetCookie();
    if (existing.length > 0) {
      headers.delete("set-cookie");
      for (const setCookie of existing) {
        headers.append("set-cookie", setCookie);
      }
    }
    for (const setCookie of queued) {
      headers.append("set-cookie", setCookie);
    }
    return new Response(response.body, {
      headers,
      status: response.status,
      statusText: response.statusText,
    });
  }
}
