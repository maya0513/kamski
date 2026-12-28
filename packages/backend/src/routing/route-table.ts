import type { Segment } from "@kamski-js/core";
import type { Endpoint } from "../endpoints/endpoint.ts";
import { assertRequirementDependencies } from "../endpoints/declaration-checks.ts";
import type { RouteEntry } from "../endpoints/route-entry.ts";

export function defineRoute(spec: {
  auth: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endpoint: Endpoint<any>;
  method: unknown;
  path: string;
  segments: unknown;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
}): RouteEntry<any> {
  return Object.freeze({
    auth: spec.auth as "public" | "required",
    endpoint: spec.endpoint,
    method: spec.method as Endpoint["method"],
    path: spec.path,
    segments: spec.segments as readonly Segment[],
  });
}

function segmentRank(segment: Segment): number {
  if (segment.kind === "static") {
    return 0;
  }
  return segment.kind === "param" ? 1 : 2;
}

export function compareRouteEntries(a: RouteEntry, b: RouteEntry): number {
  const length = Math.max(a.segments.length, b.segments.length);
  for (let index = 0; index < length; index += 1) {
    const left = a.segments[index];
    const right = b.segments[index];
    if (left === undefined) {
      return 1;
    }
    if (right === undefined) {
      return -1;
    }
    const rank = segmentRank(left) - segmentRank(right);
    if (rank !== 0) {
      return rank;
    }
    if (left.kind === "static" && right.kind === "static") {
      const order = left.value.localeCompare(right.value);
      if (order !== 0) {
        return order;
      }
    }
  }
  return a.method.localeCompare(b.method);
}

function routeKey(entry: RouteEntry): string {
  const shape = entry.segments
    .map((segment) => (segment.kind === "static" ? `s:${segment.value}` : segment.kind))
    .join("/");
  return `${entry.method} ${shape}`;
}

export function assertNoDuplicateRoutes(entries: readonly RouteEntry[]): void {
  const seen = new Set<string>();
  for (const entry of entries) {
    const key = routeKey(entry);
    if (seen.has(key)) {
      throw new Error(`duplicate route: ${entry.method} ${entry.path}`);
    }
    seen.add(key);
  }
}

export function routeEntries<Ctx>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  endpoints: readonly Endpoint<any>[],
): RouteEntry<Ctx>[] {
  const entries = endpoints.map((endpoint) =>
    defineRoute({
      auth: endpoint.access.kind,
      endpoint,
      method: endpoint.method,
      path: endpoint.path,
      segments: endpoint.segments,
    }),
  );
  assertNoDuplicateRoutes(entries);
  return entries.toSorted(
    compareRouteEntries as (a: RouteEntry<Ctx>, b: RouteEntry<Ctx>) => number,
  );
}

export interface RouteTableEntry {
  auth: "public" | "required";
  file: string;
  method: Endpoint["method"];
  path: string;
  segments: readonly Segment[];
}

export interface DiscoveredEndpoint {
  endpoint: Endpoint;
  file: string;
}

export function assertDiscoveredEndpoint(found: DiscoveredEndpoint): void {
  const { endpoint, file } = found;
  const context = `endpoint ${endpoint.method} ${endpoint.path} (${file})`;
  if (endpoint.access?.kind !== "public" && endpoint.access?.kind !== "required") {
    throw new Error(`${context}: route has no access declaration`);
  }
  if (endpoint.access.kind === "required") {
    if (endpoint.access.requires.length === 0) {
      throw new Error(
        `${context} declares auth with an empty requires list: list at least one requirement or declare auth: "public"`,
      );
    }
    assertRequirementDependencies(endpoint.access.requires, context);
  }
  const paramNames = endpoint.segments
    .filter((segment) => segment.kind !== "static")
    .map((segment) => segment.name);
  const paramsDescription = endpoint.input?.params?.description;
  if (endpoint.input?.params !== undefined && paramsDescription?.kind !== "object") {
    throw new TypeError(
      `${context} must declare input.params as an object schema naming its path parameters: ${paramNames.join(", ")}`,
    );
  }
  const declared = paramsDescription?.kind === "object" ? Object.keys(paramsDescription.shape) : [];
  const missing = paramNames.filter((name) => !declared.includes(name));
  if (missing.length > 0) {
    throw new Error(
      `${context} does not declare its path parameters in input.params: ${missing.join(", ")}`,
    );
  }
}

export function createRouteEntries(discovered: readonly DiscoveredEndpoint[]): RouteEntry[] {
  for (const found of discovered) {
    assertDiscoveredEndpoint(found);
  }
  return routeEntries(discovered.map((found) => found.endpoint));
}

export function routeTableData(discovered: readonly DiscoveredEndpoint[]): RouteTableEntry[] {
  const entries = createRouteEntries(discovered);
  const fileOf = new Map(discovered.map((found) => [found.endpoint, found.file]));
  return entries.map((entry) => ({
    auth: entry.auth as "public" | "required",
    file: fileOf.get(entry.endpoint) as string,
    method: entry.method,
    path: entry.path,
    segments: entry.segments,
  }));
}

export function assertAccessDeclared(entries: readonly RouteTableEntry[]): void {
  for (const entry of entries) {
    if (entry.auth !== "public" && entry.auth !== "required") {
      throw new Error(
        `route has no access declaration: ${entry.method} ${entry.path} (${entry.file}): declare auth: "public" or auth: { requires: [...] } on the endpoint`,
      );
    }
  }
}
