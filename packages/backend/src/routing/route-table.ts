import { route, type RouteEntry } from "../endpoints/dispatch.ts";
import {
  describeParamsProblem,
  describeRequirementProblem,
  paramsDeclarationProblem,
  requirementDependenciesProblem,
  type Endpoint,
} from "../endpoints/endpoint.ts";
import type { Segment } from "./path.ts";

export interface DiscoveredEndpoint {
  endpoint: Endpoint;
  file: string;
}

export interface RouteTableEntry {
  method: string;
  path: string;
  segments: Segment[];
  auth: "public" | "required";
  file: string;
}

function signatureSegment(segment: Segment): string {
  if (segment.kind === "static") {
    return `=${segment.value}`;
  }
  return segment.kind === "rest" ? "*" : ":";
}

function signatureOf(entry: RouteTableEntry): string {
  return `${entry.method} ${entry.segments.map((segment) => signatureSegment(segment)).join("/")}`;
}

function assertNoDuplicates(entries: readonly RouteTableEntry[]): void {
  const seen = new Map<string, string>();
  for (const entry of entries) {
    const signature = signatureOf(entry),
      previous = seen.get(signature);
    if (previous !== undefined) {
      throw new Error(
        `duplicate route: ${entry.method} ${entry.path} (${previous} and ${entry.file})`,
      );
    }
    seen.set(signature, entry.file);
  }
}

const ACCESS_KINDS: ReadonlySet<string> = new Set(["public", "required"]);

export function assertAccessDeclared(entries: readonly RouteTableEntry[]): void {
  for (const entry of entries) {
    if (!ACCESS_KINDS.has(entry.auth)) {
      throw new Error(
        `route has no access declaration: ${entry.method} ${entry.path} (${entry.file})`,
      );
    }
  }
}

function sortSegment(segment: Segment): string {
  if (segment.kind === "static") {
    return `a:${segment.value}`;
  }
  return segment.kind === "param" ? "b:" : "c:";
}

function sortKey(entry: RouteTableEntry): string {
  const segments = entry.segments.map((segment) => sortSegment(segment)).join("/");
  return `${segments}|${entry.method}|${entry.path}|${entry.file}`;
}

export function routeTableData(discovered: readonly DiscoveredEndpoint[]): RouteTableEntry[] {
  for (const found of discovered) {
    if (found.endpoint.access.kind === "required" && found.endpoint.access.requires.length === 0) {
      throw new Error(
        `route declares auth with an empty requires list: ${found.endpoint.method} ${found.endpoint.path} (${found.file})`,
      );
    }
    const problem = paramsDeclarationProblem(found.endpoint.segments, found.endpoint.input.params);
    if (problem !== null) {
      throw new Error(
        `route params do not match the path parameters: ${found.endpoint.method} ${found.endpoint.path} (${found.file}): ${describeParamsProblem(problem)}`,
      );
    }
    if (found.endpoint.access.kind === "required") {
      const dependencyProblem = requirementDependenciesProblem(found.endpoint.access.requires);
      if (dependencyProblem !== null) {
        throw new Error(
          `route requirement dependencies are not satisfied: ${found.endpoint.method} ${found.endpoint.path} (${found.file}): ${describeRequirementProblem(dependencyProblem)}`,
        );
      }
    }
  }
  const entries: RouteTableEntry[] = discovered.map((found) => ({
    auth: found.endpoint.access.kind,
    file: found.file,
    method: found.endpoint.method,
    path: found.endpoint.path,
    segments: [...found.endpoint.segments],
  }));
  assertNoDuplicates(entries);
  return entries.toSorted((a, b) => (sortKey(a) < sortKey(b) ? -1 : 1));
}

export function createRouteEntries(discovered: readonly DiscoveredEndpoint[]): RouteEntry[] {
  const data = routeTableData(discovered);
  assertAccessDeclared(data);
  const byFile = new Map(discovered.map((found) => [found.file, found.endpoint]));
  return data.map((entry) =>
    route({
      auth: entry.auth,
      endpoint: byFile.get(entry.file) as Endpoint,
      method: entry.method,
      path: entry.path,
      segments: entry.segments,
    }),
  );
}
