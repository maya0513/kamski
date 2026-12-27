import {
  type BodyFieldShape,
  isMultipartBody,
  isRawOutput,
  type MultipartBody,
  type Segment,
} from "@kamski-js/core";
import { isHttpToken } from "@kamski-js/core/internal";
import type { Schema, SchemaDescription } from "@kamski-js/validation";

import { assertResponseHeadersDeclaration } from "./declaration-checks-headers.ts";
import {
  assertCoercePlacement,
  assertFilePlacement,
  describedSchema,
} from "./declaration-checks-schema.ts";
import type { DeclaredResponses, Requirement } from "./requirements.ts";

export type ParamsDeclarationProblem =
  | { kind: "undeclared"; names: string[] }
  | { kind: "not-object"; names: string[] }
  | { extra: string[]; kind: "mismatch"; missing: string[] }
  | { kind: "shape"; name: string; shape: "param" | "rest" | "rest-element" };

function isStringLike(description: SchemaDescription): boolean {
  if (description.kind === "union") {
    return description.options.every((option) => isStringLike(option));
  }
  return (
    description.kind === "string" ||
    description.kind === "coerce-number" ||
    description.kind === "coerce-boolean" ||
    description.kind === "literal"
  );
}

function paramsShapeProblem(
  segments: readonly Segment[],
  shape: Record<string, SchemaDescription>,
): ParamsDeclarationProblem | null {
  const kinds = new Map<string, "param" | "rest">();
  for (const segment of segments) {
    if (segment.kind !== "static") {
      kinds.set(segment.name, segment.kind);
    }
  }
  for (const [name, field] of Object.entries(shape)) {
    if (kinds.get(name) === "rest") {
      if (field.kind !== "array") {
        return { kind: "shape", name, shape: "rest" };
      }
      if (!isStringLike(field.item)) {
        return { kind: "shape", name, shape: "rest-element" };
      }
    } else {
      const inner = field.kind === "optional" ? field.inner : field;
      if (!isStringLike(inner)) {
        return { kind: "shape", name, shape: "param" };
      }
    }
  }
  return null;
}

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
  if (missing.length > 0 || extra.length > 0) {
    return { extra, kind: "mismatch", missing };
  }
  return paramsShapeProblem(segments, description.shape);
}

function describeParamsProblem(problem: ParamsDeclarationProblem): string {
  if (problem.kind === "undeclared") {
    return `does not declare its path parameters in input.params: ${problem.names.join(", ")}`;
  }
  if (problem.kind === "not-object") {
    return `must declare input.params as an object schema naming its path parameters: ${problem.names.join(", ")}`;
  }
  if (problem.kind === "shape") {
    if (problem.shape === "rest") {
      return `must declare input.params.${problem.name} as an array of segment strings for the rest segment [...${problem.name}]: the handler receives the remaining segments as an array, empty when no segment remains`;
    }
    if (problem.shape === "rest-element") {
      return `must declare input.params.${problem.name} as an array of string-like segment schemas for the rest segment [...${problem.name}]: each element schema is v.string(), v.coerce, a literal, or a union of those`;
    }
    return `must declare input.params.${problem.name} as a string-like schema for the path segment [${problem.name}]: a path param is one segment string, declared with v.string(), v.coerce, a literal, or a union of those`;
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

export function assertParamsDeclaration(
  segments: readonly Segment[],
  schema: Schema<unknown> | undefined,
  context: string,
): void {
  if (schema !== undefined) {
    describedSchema("its params schema", schema, context);
  }
  const problem = paramsDeclarationProblem(segments, schema);
  if (problem?.kind === "not-object") {
    throw new TypeError(declarationProblemMessage(problem, context));
  }
  if (problem !== null) {
    throw new Error(declarationProblemMessage(problem, context));
  }
}

export type { BodyFieldShape } from "@kamski-js/core";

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
    let kind: string = inner.kind,
      format: "date" | "email" | undefined = inner.kind === "string" ? inner.format : undefined;
    if (inner.kind === "array") {
      const { item } = inner,
        itemInner = item.kind === "optional" ? item.inner : item;
      ({ kind } = itemInner);
      format = itemInner.kind === "string" ? itemInner.format : undefined;
    }
    shapes[key] = {
      ...(inner.kind === "array" ? { array: true } : {}),
      ...(format === undefined ? {} : { format }),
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
  responses: DeclaredResponses | undefined,
  subject: string,
  context: string,
): void {
  for (const [statusText, declared] of Object.entries(responses ?? {})) {
    const status = Number(statusText);
    if (!Number.isInteger(status) || status < 300 || status > 599) {
      throw new Error(
        `${context} declares ${subject} with status ${statusText}: declared error statuses are integers from 300 to 599`,
      );
    }
    const rawDeclared: unknown = declared,
      wrapped = isWrappedDeclaredResponse(rawDeclared) ? rawDeclared : null,
      unwrapped: unknown = wrapped === null ? rawDeclared : wrapped.schema;
    if (wrapped !== null && typeof wrapped.description !== "string") {
      throw new TypeError(
        `${context} declares ${subject} for status ${status} without a non-empty description`,
      );
    }
    if (
      wrapped !== null &&
      typeof wrapped.description === "string" &&
      wrapped.description.length === 0
    ) {
      throw new Error(
        `${context} declares ${subject} for status ${status} without a non-empty description`,
      );
    }
    if (wrapped !== null && "headers" in wrapped) {
      assertResponseHeadersDeclaration(
        (wrapped as { headers?: unknown }).headers,
        `${subject} headers for status ${status}`,
        context,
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
  if (rawDescription !== undefined && typeof rawDescription !== "string") {
    throw new TypeError(
      `${context} requirement "${req.name}" declares an OpenAPI description that is not a non-empty string`,
    );
  }
  if (typeof rawDescription === "string" && rawDescription.length === 0) {
    throw new Error(
      `${context} requirement "${req.name}" declares an OpenAPI description that is not a non-empty string`,
    );
  }
  const scheme = openapi.securityScheme;
  if (scheme !== undefined) {
    if (!SCHEME_NAME.test(scheme.name)) {
      throw new Error(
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
  if (header !== undefined && !isHttpToken(header.name)) {
    throw new Error(
      `${context} requirement "${req.name}" declares an OpenAPI header parameter with an invalid name: ${header.name}`,
    );
  }
  assertDeclaredResponses(openapi.responses, `requirement "${req.name}" error responses`, context);
}
