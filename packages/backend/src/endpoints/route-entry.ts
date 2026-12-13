import type { Segment } from "@kamski-js/core";
import type { Endpoint } from "./endpoint.ts";

export interface RouteEntry {
  method: string;
  path: string;
  segments: readonly Segment[];
  auth: string;
  endpoint: Endpoint;
}
