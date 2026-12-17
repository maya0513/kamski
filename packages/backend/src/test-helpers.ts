import { defineRoute, type RouteEntry } from "./endpoints/dispatch.ts";
import type { Endpoint } from "./endpoints/endpoint.ts";

export function entryOf(e: Endpoint): RouteEntry {
  return defineRoute({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}
