import type { Segment } from "../routing/path.ts";
import type { Schema, SchemaDescription } from "../validation/schema.ts";
import {
  isMultipartBody,
  type MultipartBody,
  type Requirement,
  type SseOutput,
} from "./endpoint.ts";

export type ParamsDeclarationProblem =
  | { kind: "undeclared"; names: string[] }
  | { kind: "not-object"; names: string[] }
  | { extra: string[]; kind: "mismatch"; missing: string[] };

export function paramsDeclarationProblem(
  segments: readonly Segment[],
  schema: Schema<unknown> | undefined,
): ParamsDeclarationProblem | null {
  const pathNames: string[] = [];
  for (const segment of segments) {
    if (segment.kind !== "static") {
      pathNames.push(segment.name);
    }
  }
  if (schema === undefined) {
    return pathNames.length === 0 ? null : { kind: "undeclared", names: pathNames };
  }
  const { description } = schema;
  if (description?.kind !== "object") {
    return pathNames.length === 0 ? null : { kind: "not-object", names: pathNames };
  }
  const declaredNames = Object.keys(description.shape),
    missing = pathNames.filter((name) => !declaredNames.includes(name)),
    extra = declaredNames.filter((name) => !pathNames.includes(name));
  return missing.length === 0 && extra.length === 0 ? null : { extra, kind: "mismatch", missing };
}

export function describeParamsProblem(problem: ParamsDeclarationProblem): string {
  if (problem.kind === "undeclared") {
    return `does not declare its path parameters in input.params: ${problem.names.join(", ")}`;
  }
  if (problem.kind === "not-object") {
    return `must declare input.params as an object schema naming its path parameters: ${problem.names.join(", ")}`;
  }
  const details: string[] = [];
  if (problem.missing.length > 0) {
    details.push(`not declared: ${problem.missing.join(", ")}`);
  }
  if (problem.extra.length > 0) {
    details.push(`not in the path: ${problem.extra.join(", ")}`);
  }
  return `declares input.params that do not match its path parameters (${details.join("; ")})`;
}

export type RequirementDependencyProblem =
  | { dependency: string; kind: "missing"; requirement: string }
  | { dependency: string; kind: "order"; requirement: string }
  | { kind: "duplicate"; name: string };

export function requirementDependenciesProblem(
  requires: readonly Requirement<unknown, unknown>[],
): RequirementDependencyProblem | null {
  const firstIndex = new Map<Requirement<unknown, unknown>, number>();
  for (const [index, req] of requires.entries()) {
    if (!firstIndex.has(req)) {
      firstIndex.set(req, index);
    }
  }
  const seen = new Set<Requirement<unknown, unknown>>(),
    seenNames = new Set<string>();
  for (const [index, req] of requires.entries()) {
    if (seen.has(req) || seenNames.has(req.name)) {
      return { kind: "duplicate", name: req.name };
    }
    seen.add(req);
    seenNames.add(req.name);
    for (const dep of req.dependsOn) {
      const depIndex = firstIndex.get(dep);
      if (depIndex === undefined) {
        return { dependency: dep.name, kind: "missing", requirement: req.name };
      }
      if (depIndex >= index) {
        return { dependency: dep.name, kind: "order", requirement: req.name };
      }
    }
  }
  return null;
}

export function describeRequirementProblem(problem: RequirementDependencyProblem): string {
  if (problem.kind === "duplicate") {
    return `lists the requirement "${problem.name}" more than once in auth.requires: a requirement may appear only once`;
  }
  if (problem.kind === "missing") {
    return `the requirement "${problem.requirement}" depends on "${problem.dependency}", which is not listed in auth.requires`;
  }
  return `the requirement "${problem.requirement}" depends on "${problem.dependency}", which does not appear before it in auth.requires: a dependency must be listed before the requirement that uses it`;
}

function describedSchema(
  subject: string,
  schema: Schema<unknown>,
  options: { method: string; path: string },
): SchemaDescription {
  const { description } = schema;
  if (description === undefined) {
    throw new TypeError(
      `endpoint ${options.method} ${options.path} declares ${subject} without a description: the declaration rules for this position cannot be verified without a description; build the schema with the v.* builders or pass a description to makeSchema`,
    );
  }
  return description;
}

export function assertParamsDeclaration(
  segments: readonly Segment[],
  schema: Schema<unknown> | undefined,
  options: { method: string; path: string },
): void {
  const problem = paramsDeclarationProblem(segments, schema);
  if (problem !== null) {
    throw new TypeError(
      `endpoint ${options.method} ${options.path} ${describeParamsProblem(problem)}`,
    );
  }
  if (schema !== undefined) {
    describedSchema("its params schema", schema, options);
  }
}

function containsCoerce(description: SchemaDescription): boolean {
  if (description.kind === "coerce-number" || description.kind === "coerce-boolean") {
    return true;
  }
  if (description.kind === "array") {
    return containsCoerce(description.item);
  }
  if (description.kind === "optional") {
    return containsCoerce(description.inner);
  }
  if (description.kind === "object") {
    return Object.values(description.shape).some((field) => containsCoerce(field));
  }
  if (description.kind === "union") {
    return description.options.some((option) => containsCoerce(option));
  }
  return false;
}

export function assertCoercePlacement(
  where: "body" | "output",
  schema: Schema<unknown> | undefined,
  options: { method: string; path: string },
): void {
  if (schema === undefined) {
    return;
  }
  const description = describedSchema(
    where === "body" ? "its JSON body schema" : "its output schema",
    schema,
    options,
  );
  if (!containsCoerce(description)) {
    return;
  }
  if (where === "body") {
    throw new TypeError(
      `endpoint ${options.method} ${options.path} uses v.coerce in a JSON body: v.coerce is only supported where the transport delivers strings (query, params, or a multipart body)`,
    );
  }
  throw new TypeError(
    `endpoint ${options.method} ${options.path} uses v.coerce in output: v.coerce converts values that arrive as strings and has no role in an output schema`,
  );
}

function containsFile(description: SchemaDescription | undefined): boolean {
  if (description === undefined) {
    return false;
  }
  if (description.kind === "file") {
    return true;
  }
  if (description.kind === "array") {
    return containsFile(description.item);
  }
  if (description.kind === "optional") {
    return containsFile(description.inner);
  }
  if (description.kind === "object") {
    return Object.values(description.shape).some((field) => containsFile(field));
  }
  if (description.kind === "union") {
    return description.options.some((option) => containsFile(option));
  }
  return false;
}

export function assertFilePlacement(
  where: "body" | "events" | "params" | "query",
  schema: Schema<unknown> | undefined,
  options: { method: string; path: string },
): void {
  if (schema === undefined) {
    return;
  }
  if (where === "body") {
    describedSchema("its JSON body schema", schema, options);
  } else if (where === "query") {
    describedSchema("its query schema", schema, options);
  }
  if (containsFile(schema.description)) {
    throw new TypeError(
      `endpoint ${options.method} ${options.path} declares v.file in ${where}: v.file is only supported in a multipart body`,
    );
  }
}

export function assertSseDeclaration(
  output: SseOutput,
  options: { method: string; path: string },
): void {
  if (options.method !== "GET") {
    throw new TypeError(
      `endpoint ${options.method} ${options.path} declares sse events: sse endpoints must use GET, because clients subscribe with EventSource`,
    );
  }
  const entries = Object.entries(output.events);
  if (entries.length === 0) {
    throw new TypeError(
      `endpoint ${options.method} ${options.path} declares sse with no events: declare at least one event schema`,
    );
  }
  for (const [name, schema] of entries) {
    if (typeof (schema as { run?: unknown }).run !== "function") {
      throw new TypeError(
        `endpoint ${options.method} ${options.path} declares sse event "${name}" that is not a schema`,
      );
    }
    describedSchema(`sse event "${name}" with a schema`, schema, options);
    assertCoercePlacement("output", schema, options);
    assertFilePlacement("events", schema, options);
  }
}

export interface BodyFieldShape {
  array?: boolean;
  kind?: string;
  required?: boolean;
}

export function hasUndescribedBody(
  body: Schema<unknown> | MultipartBody<Schema<unknown>> | undefined,
): boolean {
  if (body === undefined) {
    return false;
  }
  const schema = isMultipartBody(body) ? body.schema : body;
  return schema.description === undefined;
}

export function bodyFieldShapes(
  body: Schema<unknown> | MultipartBody<Schema<unknown>> | undefined,
): Record<string, BodyFieldShape> | undefined {
  const schema = isMultipartBody(body) ? body.schema : body,
    description = schema?.description;
  if (description?.kind !== "object") {
    return undefined;
  }
  const shapes: Record<string, BodyFieldShape> = {};
  for (const [key, field] of Object.entries(description.shape)) {
    const optional = field.kind === "optional",
      inner = optional ? field.inner : field;
    let kind: string = inner.kind;
    if (inner.kind === "array") {
      const { item } = inner;
      kind = item.kind === "optional" ? item.inner.kind : item.kind;
    }
    shapes[key] = {
      ...(inner.kind === "array" ? { array: true } : {}),
      kind,
      ...(optional ? {} : { required: true }),
    };
  }
  return shapes;
}
