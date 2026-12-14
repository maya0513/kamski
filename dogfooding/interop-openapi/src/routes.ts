import { generateOpenApi, routeEntries, type RouteEntry } from "@kamski-js/backend";
import { endpoints } from "./endpoints.ts";

export const routes: RouteEntry[] = routeEntries(endpoints);

export function openApiDocument(): Record<string, unknown> {
  return generateOpenApi(routes, { title: "Reading List API", version: "0.1.0" });
}
