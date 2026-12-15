import { defineRoute, type Endpoint, type RouteEntry } from "@kamski-js/backend";

export function entryOf(e: Endpoint): RouteEntry {
  return defineRoute({
    auth: e.access.kind,
    endpoint: e,
    method: e.method,
    path: e.path,
    segments: e.segments,
  });
}
