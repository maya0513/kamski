import type { Segment } from "../routing/path.ts";
import type { Schema, SchemaDescription } from "../validation/schema.ts";
import { isMultipartBody, isRawOutput, type MultipartBody, type RawOutput } from "./outputs.ts";
import type { Requirement } from "./requirements.ts";

export {
  assertHeadersDeclaration,
  assertSseDeclaration,
  headerFieldNames,
} from "./declaration-checks-headers.ts";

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

function describeParamsProblem(problem: ParamsDeclarationProblem): string {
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

function describeRequirementProblem(problem: RequirementDependencyProblem): string {
  if (problem.kind === "duplicate") {
    return `lists the requirement "${problem.name}" more than once in auth.requires: a requirement may appear only once`;
  }
  if (problem.kind === "missing") {
    return `requires "${problem.requirement}", which depends on "${problem.dependency}", but "${problem.dependency}" is not listed in auth.requires`;
  }
  return `requires "${problem.requirement}", which depends on "${problem.dependency}", but "${problem.dependency}" does not appear before it in auth.requires: a dependency must be listed before the requirement that uses it`;
}

export type DeclarationProblem = ParamsDeclarationProblem | RequirementDependencyProblem;

export function endpointContext(method: string, path: string, file?: string): string {
  return file === undefined ? `endpoint ${method} ${path}` : `endpoint ${method} ${path} (${file})`;
}

export function declarationProblemMessage(problem: DeclarationProblem, context: string): string {
  const detail =
    problem.kind === "duplicate" || problem.kind === "missing" || problem.kind === "order"
      ? describeRequirementProblem(problem)
      : describeParamsProblem(problem);
  return `${context} ${detail}`;
}

export function undescribedSchemaMessage(subject: string, context: string): string {
  return `${context} declares ${subject} without a description: the declaration rules for this position cannot be verified without a description; build the schema with the v.* builders or pass a description to makeSchema`;
}

export function describedSchema(
  subject: string,
  schema: Schema<unknown>,
  context: string,
): SchemaDescription {
  const { description } = schema;
  if (description === undefined) {
    throw new TypeError(undescribedSchemaMessage(subject, context));
  }
  return description;
}

export function assertParamsDeclaration(
  segments: readonly Segment[],
  schema: Schema<unknown> | undefined,
  context: string,
): void {
  if (schema !== undefined) {
    describedSchema("its params schema", schema, context);
  }
  const problem = paramsDeclarationProblem(segments, schema);
  if (problem !== null) {
    throw new TypeError(declarationProblemMessage(problem, context));
  }
}

function descriptionContains(
  description: SchemaDescription | undefined,
  kinds: ReadonlySet<string>,
): boolean {
  if (description === undefined) {
    return false;
  }
  if (kinds.has(description.kind)) {
    return true;
  }
  if (description.kind === "array") {
    return descriptionContains(description.item, kinds);
  }
  if (description.kind === "optional") {
    return descriptionContains(description.inner, kinds);
  }
  if (description.kind === "object") {
    return Object.values(description.shape).some((field) => descriptionContains(field, kinds));
  }
  if (description.kind === "union") {
    return description.options.some((option) => descriptionContains(option, kinds));
  }
  return false;
}

const COERCE_KINDS: ReadonlySet<string> = new Set(["coerce-boolean", "coerce-number"]);

const FILE_KINDS: ReadonlySet<string> = new Set(["file"]);

export function assertCoercePlacement(
  where: "body" | "output",
  description: SchemaDescription,
  context: string,
): void {
  if (!descriptionContains(description, COERCE_KINDS)) {
    return;
  }
  if (where === "body") {
    throw new TypeError(
      `${context} uses v.coerce in a JSON body: v.coerce is only supported where the transport delivers strings (query, params, or a multipart body)`,
    );
  }
  throw new TypeError(
    `${context} uses v.coerce in output: v.coerce converts values that arrive as strings and has no role in an output schema`,
  );
}

export function assertFilePlacement(
  where: "body" | "error responses" | "events" | "params" | "query",
  description: SchemaDescription | undefined,
  context: string,
): void {
  if (descriptionContains(description, FILE_KINDS)) {
    throw new TypeError(
      `${context} declares v.file in ${where}: v.file is only supported in a multipart body`,
    );
  }
}

export function assertSseDeclaration(output: SseOutput, method: string, context: string): void {
  if (method !== "GET") {
    throw new TypeError(
      `${context} declares sse events: sse endpoints must use GET, because clients subscribe with EventSource`,
    );
  }
  const entries = Object.entries(output.events);
  if (entries.length === 0) {
    throw new TypeError(
      `${context} declares sse with no events: declare at least one event schema`,
    );
  }
  for (const [name, schema] of entries) {
    if (typeof (schema as { run?: unknown }).run !== "function") {
      throw new TypeError(`${context} declares sse event "${name}" that is not a schema`);
    }
    const description = describedSchema(`its sse event "${name}" schema`, schema, context);
    assertCoercePlacement("output", description, context);
    assertFilePlacement("events", description, context);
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

function isWrappedDeclaredResponse(
  value: unknown,
): value is { schema: unknown; description: unknown } {
  return typeof value === "object" && value !== null && "schema" in value;
}

function isSchemaLike(value: unknown): value is Schema<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { run?: unknown }).run === "function"
  );
}

export function assertDeclaredResponses(
  responses:
    | Readonly<
        Record<
          number,
          Schema<unknown> | RawOutput | { schema: Schema<unknown> | RawOutput; description: string }
        >
      >
    | undefined,
  subject: string,
  context: string,
): void {
  for (const [statusText, declared] of Object.entries(responses ?? {})) {
    const status = Number(statusText);
    if (!Number.isInteger(status) || status < 300 || status > 599) {
      throw new TypeError(
        `${context} declares ${subject} with status ${statusText}: declared error statuses are integers from 300 to 599`,
      );
    }
    const rawDeclared: unknown = declared,
      wrapped = isWrappedDeclaredResponse(rawDeclared) ? rawDeclared : null,
      unwrapped: unknown = wrapped === null ? rawDeclared : wrapped.schema;
    if (
      wrapped !== null &&
      (typeof wrapped.description !== "string" || wrapped.description.length === 0)
    ) {
      throw new TypeError(
        `${context} declares ${subject} for status ${status} without a non-empty description`,
      );
    }
    if (!isRawOutput(unwrapped)) {
      if (!isSchemaLike(unwrapped)) {
        throw new TypeError(
          `${context} declares ${subject} for status ${status} that is neither a schema nor a raw output`,
        );
      }
      const description = describedSchema(
        `its ${subject} schema for status ${status}`,
        unwrapped,
        context,
      );
      assertCoercePlacement("output", description, context);
      assertFilePlacement("error responses", description, context);
    }
  }
}

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;
const SCHEME_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/u;

function isTypedScheme(value: unknown): boolean {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const type: unknown = (value as { type?: unknown }).type;
  return typeof type === "string" && type.length > 0;
}

export function assertRequirementOpenApi(
  req: Requirement<unknown, unknown>,
  context: string,
): void {
  const { openapi } = req;
  if (openapi === undefined) {
    return;
  }
  const rawDescription: unknown = openapi.description;
  if (
    rawDescription !== undefined &&
    (typeof rawDescription !== "string" || rawDescription.length === 0)
  ) {
    throw new TypeError(
      `${context} requirement "${req.name}" declares an OpenAPI description that is not a non-empty string`,
    );
  }
  const scheme = openapi.securityScheme;
  if (scheme !== undefined) {
    if (!SCHEME_NAME.test(scheme.name)) {
      throw new TypeError(
        `${context} requirement "${req.name}" declares an OpenAPI security scheme name outside the scheme name shape: ${scheme.name}`,
      );
    }
    if (!isTypedScheme(scheme.scheme)) {
      throw new TypeError(
        `${context} requirement "${req.name}" declares an OpenAPI security scheme without a type`,
      );
    }
  }
  const header = openapi.headerParameter;
  if (header !== undefined && !HEADER_NAME.test(header.name)) {
    throw new TypeError(
      `${context} requirement "${req.name}" declares an OpenAPI header parameter with an invalid name: ${header.name}`,
    );
  }
  assertDeclaredResponses(openapi.responses, `requirement "${req.name}" error responses`, context);
}
