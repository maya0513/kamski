import { createDispatcher, defineRoute, type Endpoint, type RouteEntry } from "@kamski-js/backend";

export function entryWith(ep: Endpoint, auth: string): RouteEntry {
  return defineRoute({
    auth,
    endpoint: ep,
    method: ep.method,
    path: ep.path,
    segments: ep.segments,
  });
}

export function entryOf(ep: Endpoint): RouteEntry {
  return entryWith(ep, ep.access.kind);
}

export function caller(
  routes: RouteEntry[],
  ctx: unknown,
): (path: string, init?: RequestInit) => Promise<Response> {
  const handler = createDispatcher(routes, ctx);
  return async (path: string, init?: RequestInit): Promise<Response> => {
    const response = await handler(new Request(`http://localhost${path}`, init));
    return response;
  };
}

export const okHandler = async (): Promise<{ ok: boolean }> => ({ ok: true });
