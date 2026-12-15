export interface DispatchEndpointLike {
  access: { kind: string };
  method: unknown;
  path: string;
  segments: unknown;
}

export interface DispatchHelpers<Endpoint extends DispatchEndpointLike, Entry> {
  caller(
    this: void,
    routes: Entry[],
    ctx: unknown,
  ): (path: string, init?: RequestInit) => Promise<Response>;
  entryOf(this: void, ep: Endpoint): Entry;
  entryWith(this: void, ep: Endpoint, auth: string): Entry;
}

export function createDispatchHelpers<Endpoint extends DispatchEndpointLike, Entry>(deps: {
  createDispatcher(routes: Entry[], ctx: unknown): (request: Request) => Promise<Response>;
  defineRoute(spec: {
    auth: string;
    endpoint: Endpoint;
    method: Endpoint["method"];
    path: string;
    segments: Endpoint["segments"];
  }): Entry;
}): DispatchHelpers<Endpoint, Entry> {
  const entryWith = (ep: Endpoint, auth: string): Entry =>
    deps.defineRoute({
      auth,
      endpoint: ep,
      method: ep.method,
      path: ep.path,
      segments: ep.segments,
    });
  return {
    caller: (routes, ctx) => {
      const handler = deps.createDispatcher(routes, ctx);
      return async (path: string, init?: RequestInit): Promise<Response> => {
        const response = await handler(new Request(`http://localhost${path}`, init));
        return response;
      };
    },
    entryOf: (ep) => entryWith(ep, ep.access.kind),
    entryWith,
  };
}

export const okHandler = async (): Promise<{ ok: boolean }> => ({ ok: true });
