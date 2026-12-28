import { requestRegistry } from "./request-registry.ts";
const REGISTRY_KEY = Symbol.for("kamski.queuedSetCookies");

function registry(): WeakMap<Request, string[]> {
  return requestRegistry<string[]>(REGISTRY_KEY);
}

registry();

export function queueResponseSetCookie(request: Request, cookie: string): void {
  const existing = registry().get(request);
  if (existing === undefined) {
    registry().set(request, [cookie]);
  } else {
    existing.push(cookie);
  }
}

export function takeQueuedSetCookies(request: Request): string[] {
  const cookies = registry().get(request) ?? [];
  registry().delete(request);
  return cookies;
}

export function withMutatedHeaders(
  response: Response,
  mutate: (headers: Headers) => void,
): Response {
  try {
    mutate(response.headers);
    return response;
  } catch {
    const headers = new Headers();
    for (const [name, value] of response.headers) {
      if (name !== "set-cookie") {
        headers.append(name, value);
      }
    }
    for (const cookie of response.headers.getSetCookie()) {
      headers.append("set-cookie", cookie);
    }
    mutate(headers);
    return new Response(response.body, {
      headers,
      status: response.status,
      statusText: response.statusText,
    });
  }
}

export function applyQueuedSetCookies(request: Request, response: Response): Response {
  const cookies = takeQueuedSetCookies(request);
  if (cookies.length === 0) {
    return response;
  }
  return withMutatedHeaders(response, (headers) => {
    for (const cookie of cookies) {
      headers.append("set-cookie", cookie);
    }
  });
}
