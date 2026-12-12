import { dispatchRequest, route, type Endpoint, type RouteEntry } from "@kamski-js/backend";
import { endpoints } from "./endpoints.ts";
import type { AppCtx } from "./hikes.ts";

export function routeEntries(list: readonly Endpoint[]): RouteEntry[] {
  return list.map((entry) =>
    route({
      auth: entry.access.kind,
      endpoint: entry,
      method: entry.method,
      path: entry.path,
      segments: entry.segments,
    }),
  );
}

export function createApiHandler(appCtx: AppCtx): (request: Request) => Promise<Response> {
  const routes = routeEntries(endpoints);
  return async (request: Request): Promise<Response> => {
    const response = await dispatchRequest(routes, request, { ctx: appCtx });
    if (response === null) {
      return Response.json({ error: "host_not_found" }, { status: 404 });
    }
    return response;
  };
}
