const queuedSetCookies = new WeakMap<Request, string[]>();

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
