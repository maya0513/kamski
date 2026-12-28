import type { Issue } from "@kamski-js/validation";
import type { Endpoint } from "./endpoint.ts";
import type { RouteEntry } from "./route-entry.ts";

const EMPTY_DEPS: readonly unknown[] = Object.freeze([]);

export type ResolveRequirementsResult =
  | { response: Response; values?: undefined }
  | { response?: undefined; values: unknown[] };

export async function resolveRequirements(args: {
  ctx: unknown;
  entry: RouteEntry;
  freshEmptyDeps: boolean;
  request: Request;
  trackDeps: boolean;
}): Promise<ResolveRequirementsResult> {
  const { endpoint } = args.entry;
  if (endpoint.access?.kind !== "required") {
    return { values: [] };
  }
  const { requires } = endpoint.access;
  const values: unknown[] = [];
  for (const requirement of requires) {
    const deps = requirement.dependsOn ?? [];
    let depValues: readonly unknown[];
    if (!args.trackDeps || deps.length === 0) {
      depValues = args.freshEmptyDeps ? Object.freeze([]) : EMPTY_DEPS;
    } else {
      depValues = deps.map((dependency) => values[requires.indexOf(dependency)]);
    }
    const result = await requirement.resolve(args.request, args.ctx, depValues);
    if (!result.ok) {
      return { response: result.response };
    }
    values.push(result.value);
  }
  return { values };
}

export function validationFailedResponse(issues: Issue[]): Response {
  return new Response(JSON.stringify({ error: "validation_failed", issues }), {
    headers: { "content-type": "application/json; charset=utf-8" },
    status: 400,
  });
}

export function endpointContext(endpoint: Endpoint): string {
  return `endpoint ${endpoint.method} ${endpoint.path}`;
}
