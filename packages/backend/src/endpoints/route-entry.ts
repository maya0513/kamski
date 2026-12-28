import type { Segment } from "@kamski-js/core";
import type { Endpoint } from "./endpoint.ts";
import type { Method } from "./endpoint-options.ts";

export interface RouteEntry<Ctx = unknown> {
  readonly auth: string;
  readonly endpoint: Endpoint<Ctx>;
  readonly method: Method;
  readonly path: string;
  readonly segments: readonly Segment[];
}
