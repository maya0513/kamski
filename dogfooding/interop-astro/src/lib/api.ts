import { dispatchRequest } from "@kamski-js/backend";
import type { AppCtx } from "./hikes.ts";
import { routes } from "./routes.generated.ts";

export function createApiHandler(appCtx: AppCtx): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const response = await dispatchRequest(routes, request, { ctx: appCtx });
    if (response === null) {
      return Response.json({ error: "host_not_found" }, { status: 404 });
    }
    return response;
  };
}
