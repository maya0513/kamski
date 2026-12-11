import type { Segment } from "../routing/path.ts";
import type { Endpoint } from "./endpoint.ts";

export interface RouteEntry {
  method: string;
  path: string;
  segments: readonly Segment[];
  auth: string;
  endpoint: Endpoint;
}
