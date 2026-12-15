import { appendIssues } from "@kamski-js/validation/internal";
import type { Issue, Result, Schema } from "@kamski-js/validation";
import type { Requirement, RuntimeInputSpec } from "./endpoint.ts";
import type { RouteEntry } from "./route-entry.ts";

const EMPTY_DEPS: readonly unknown[] = Object.freeze([]),
  PARAMS_PATH: readonly string[] = Object.freeze(["params"]),
  QUERY_PATH: readonly string[] = Object.freeze(["query"]),
  HEADERS_PATH: readonly string[] = Object.freeze(["headers"]);

export async function resolveRequirements(args: {
  entry: RouteEntry;
  request: Request;
  ctx: unknown;
  trackDeps: boolean;
  freshEmptyDeps: boolean;
}): Promise<{ values: unknown[] } | { response: Response }> {
  const { entry } = args;
  if (entry.endpoint.access.kind !== "required") {
    return { values: [] };
  }
  const values = args.trackDeps ? new Map<Requirement<unknown, unknown>>() : null,
    resolved: unknown[] = [],
    { requires } = entry.endpoint.access,
    step = async (index: number): Promise<{ values: unknown[] } | { response: Response }> => {
      const req = requires[index];
      if (req === undefined) {
        return { values: resolved };
      }
      let depValues: readonly unknown[] = EMPTY_DEPS;
      if (values !== null && (args.freshEmptyDeps || req.dependsOn.length > 0)) {
        depValues = req.dependsOn.map((dep) => values.get(dep));
      }
      const result = await req.resolve(args.request, args.ctx, depValues);
      if (!result.ok) {
        return { response: result.response };
      }
      values?.set(req, result.value);
      resolved.push(result.value);
      return step(index + 1);
    };
  const result = await step(0);
  return result;
}

export function declaredHeaders(
  request: Request,
  names: readonly string[],
): Record<string, string> {
  const declared: Record<string, string> = Object.create(null) as Record<string, string>;
  for (const name of names) {
    const value = request.headers.get(name);
    if (value !== null) {
      declared[name] = value;
    }
  }
  return declared;
}

export interface InputParts {
  params: unknown;
  query: unknown;
  headers: unknown;
  issues: Issue[] | null;
}

export function validateInputParts(
  spec: RuntimeInputSpec,
  raw: {
    params: Record<string, string>;
    query(): Record<string, string | string[]>;
    headers(): Record<string, string>;
  },
): InputParts {
  let issues: Issue[] | null = null;
  const part = (
    schema: Schema<unknown> | undefined,
    value: () => unknown,
    path: readonly string[],
  ): unknown => {
    if (schema === undefined) {
      return {};
    }
    const result: Result<unknown> = schema.runAt(value(), path);
    if (!result.ok) {
      issues = appendIssues(issues, result.issues);
      return {};
    }
    return result.value;
  };
  const params = part(spec.params, () => raw.params, PARAMS_PATH);
  const query = part(spec.query, () => raw.query(), QUERY_PATH);
  const headers = part(spec.headers, () => raw.headers(), HEADERS_PATH);
  return { headers, issues, params, query };
}
