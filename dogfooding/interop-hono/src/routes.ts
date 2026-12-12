import { route, type Endpoint, type RouteEntry } from "@kamski-js/backend";
import health from "./endpoints/health.ts";
import noteCreate from "./endpoints/note-create.ts";
import noteDetail from "./endpoints/note-detail.ts";
import notes from "./endpoints/notes.ts";

export const endpoints: Endpoint[] = [notes, noteDetail, noteCreate, health];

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
