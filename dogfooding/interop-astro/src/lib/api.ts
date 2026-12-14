import { dispatchRequest, routeEntries } from "@kamski-js/backend";
import { endpoints } from "./endpoints.ts";
import type { AppCtx } from "./hikes.ts";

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
