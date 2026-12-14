import { defineRoute, type RouteEntry } from "../src/endpoints/dispatch.ts";
import type { Endpoint } from "../src/endpoints/endpoint.ts";

export function entryOf(e: Endpoint): RouteEntry {
  return defineRoute({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}
