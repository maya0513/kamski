import { generateOpenApi, route, type Endpoint, type RouteEntry } from "@kamski-js/backend";
import { endpoints } from "./endpoints.ts";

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

export const routes: RouteEntry[] = routeEntries(endpoints);

export function openApiDocument(): Record<string, unknown> {
  return generateOpenApi(routes, { title: "Reading List API", version: "0.1.0" });
}
