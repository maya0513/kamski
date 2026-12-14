import { routeEntries, type RouteEntry } from "@kamski-js/backend";
import health from "./endpoints/health.ts";
import noteCreate from "./endpoints/note-create.ts";
import noteDetail from "./endpoints/note-detail.ts";
import notes from "./endpoints/notes.ts";

export const endpoints = [notes, noteDetail, noteCreate, health];

export const routes: RouteEntry[] = routeEntries(endpoints);
