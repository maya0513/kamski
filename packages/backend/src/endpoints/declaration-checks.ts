import { isRawOutput, type Segment } from "@kamski-js/core";
import type { Schema } from "@kamski-js/validation";
import { isSchema } from "./endpoint.ts";
import type {
  ErrorsDeclaration,
  NormalizedDeclaredResponse,
  Requirement,
} from "./endpoint-options.ts";
import { assertResponseHeadersDeclaration } from "./declaration-checks-headers.ts";
import {
  assertNoCoerce,
  assertNoFile,
  describedSchema,
  isRecordValue,
  isStringLike,
} from "./declaration-checks-schema.ts";

export interface RequirementDependenciesProblem {
  dependency: string;
  kind: "mismatch" | "missing" | "order";
  requirement: string;
}

export function requirementDependenciesProblem(
  requires: readonly Requirement<unknown, never>[],
): RequirementDependenciesProblem | null {
  for (const [index, requirement] of requires.entries()) {
    for (const dependency of requirement.dependsOn ?? []) {
      const listedAt = requires.indexOf(dependency);
      if (listedAt !== -1 && listedAt < index) {
        continue;
      }
      if (listedAt !== -1) {
        return { dependency: dependency.name, kind: "order", requirement: requirement.name };
      }
      const namesake = requires.some(
        (candidate, candidateIndex) => candidateIndex < index && candidate.name === dependency.name,
      );
      return {
        dependency: dependency.name,
        kind: namesake ? "mismatch" : "missing",
        requirement: requirement.name,
      };
    }
  }
  return null;
}

export function assertRequirementDependencies(
  requires: readonly Requirement<unknown, never>[],
  context: string,
): void {
  const seen = new Set<string>();
  for (const requirement of requires) {
    if (seen.has(requirement.name)) {
      throw new Error(
        `${context} lists the requirement "${requirement.name}" more than once in auth.requires`,
      );
    }
    seen.add(requirement.name);
  }
  const problem = requirementDependenciesProblem(requires);
  if (problem === null) {
    return;
  }
  if (problem.kind === "order") {
    throw new Error(
      `${context} requires "${problem.requirement}", which depends on "${problem.dependency}", but "${problem.dependency}" does not appear before it in auth.requires`,
    );
  }
  if (problem.kind === "mismatch") {
    throw new Error(
      `${context} requires "${problem.requirement}", which depends on "${problem.dependency}", but the listed "${problem.dependency}" is a different requirement instance: instance mismatch, so list the exact requirement instance it was bound to`,
    );
  }
  throw new Error(
    `${context} requires "${problem.requirement}", which depends on "${problem.dependency}", but "${problem.dependency}" is not listed in auth.requires`,
  );
}

export function assertParamsDeclaration(
  segments: readonly Segment[],
  schema: Schema<unknown> | undefined,
  context: string,
): void {
  const params = segments.filter(
    (segment): segment is Extract<Segment, { kind: "param" | "rest" }> => segment.kind !== "static",
  );
  if (schema === undefined) {
    if (params.length > 0) {
      throw new Error(
        `${context} does not declare its path parameters in input.params: ${params.map((param) => param.name).join(", ")}`,
      );
    }
    return;
  }
  const description = describedSchema(schema, context, "params");
  if (description.kind !== "object" && params.length === 0) {
    return;
  }
  if (description.kind !== "object") {
    const names = params.map((param) => param.name).join(", ");
    throw new TypeError(
      `${context} must declare input.params as an object schema naming its path parameters: ${names}`,
    );
  }
  const declared = Object.keys(description.shape);
  const notDeclared = params.map((param) => param.name).filter((name) => !declared.includes(name));
  const notInPath = declared.filter((name) => !params.some((param) => param.name === name));
  if (notDeclared.length > 0 || notInPath.length > 0) {
    const parts: string[] = [];
    if (notDeclared.length > 0) {
      parts.push(`not declared: ${notDeclared.join(", ")}`);
    }
    if (notInPath.length > 0) {
      parts.push(`not in the path: ${notInPath.join(", ")}`);
    }
    throw new Error(
      `${context} declares input.params fields that do not match its path parameters (${parts.join("; ")})`,
    );
  }
  for (const param of params) {
    const field = description.shape[param.name] as NonNullable<(typeof description.shape)[string]>;
    if (param.kind === "rest") {
      if (field.kind !== "array") {
        throw new Error(
          `${context} must declare input.params.${param.name} as an array of segment strings for the rest segment [...${param.name}]`,
        );
      }
      if (!isStringLike(field.item) || field.item.kind === "optional") {
        throw new Error(
          `${context} must declare input.params.${param.name} as an array of string-like segment schemas for the rest segment [...${param.name}]`,
        );
      }
    } else if (!isStringLike(field)) {
      throw new Error(
        `${context} must declare input.params.${param.name} as a string-like schema for the path segment [${param.name}]`,
      );
    }
  }
  assertNoFile(description, context, "params");
}

export function assertDeclaredResponses(
  errors: ErrorsDeclaration | undefined,
  subject: string,
  context: string,
): Record<number, NormalizedDeclaredResponse> {
  const normalized: Record<number, NormalizedDeclaredResponse> = {};
  if (errors === undefined) {
    return normalized;
  }
  if (!isRecordValue(errors)) {
    throw new TypeError(`${context} declares ${subject} outside an object keyed by status`);
  }
  for (const [statusText, declared] of Object.entries(errors)) {
    const status = Number(statusText);
    if (!Number.isInteger(status) || status < 300 || status > 599) {
      throw new Error(
        `${context} declares ${subject} with status ${statusText}: declared error statuses are integers from 300 to 599`,
      );
    }
    normalized[status] = normalizeDeclaredResponse(declared, subject, status, context);
  }
  return normalized;
}

function normalizeDeclaredResponse(
  declared: unknown,
  subject: string,
  status: number,
  context: string,
): NormalizedDeclaredResponse {
  if (
    isRawOutput(declared) ||
    isSchema(declared) ||
    (isRecordValue(declared) && typeof declared.run === "function")
  ) {
    assertErrorSchema(declared, subject, status, context);
    return { schema: declared as never };
  }
  if (
    isRecordValue(declared) &&
    ("schema" in declared || "description" in declared || "headers" in declared)
  ) {
    for (const key of Object.keys(declared)) {
      if (key !== "description" && key !== "headers" && key !== "schema") {
        throw new Error(
          `${context} declares ${subject} for status ${status} with the unknown field "${key}": known fields are description, headers, schema`,
        );
      }
    }
    if (
      declared.description !== undefined &&
      (typeof declared.description !== "string" || declared.description === "")
    ) {
      const message = `${context} declares ${subject} for status ${status} without a non-empty description`;
      if (typeof declared.description !== "string") {
        throw new TypeError(message);
      }
      throw new Error(message);
    }
    const { schema } = declared;
    if (!isRawOutput(schema) && !isSchema(schema)) {
      throw new Error(
        `${context} declares ${subject} for status ${status} with a schema that is neither a schema nor a raw output`,
      );
    }
    assertErrorSchema(schema, subject, status, context);
    const headers =
      declared.headers === undefined
        ? undefined
        : assertResponseHeadersDeclaration(
            declared.headers,
            `${subject} headers for status ${status}`,
            context,
          );
    return {
      ...(declared.description === undefined ? {} : { description: declared.description }),
      ...(headers === undefined ? {} : { headers }),
      schema,
    };
  }
  throw new Error(
    `${context} declares ${subject} for status ${status} that is neither a schema nor a raw output`,
  );
}

function assertErrorSchema(
  schema: unknown,
  subject: string,
  status: number,
  context: string,
): void {
  if (isRawOutput(schema)) {
    return;
  }
  if ((schema as Schema<unknown>).description === undefined) {
    throw new Error(
      `${context} declares its ${subject} schema for status ${status} without a description: the declaration rules for this position cannot be verified without a description; build the schema with the v.* builders or pass a description to makeSchema`,
    );
  }
  const described = describedSchema(
    schema as Schema<unknown>,
    context,
    `${subject} for status ${status}`,
  );
  assertNoCoerce(described, context, "output");
  assertNoFile(described, context, "output");
}

export function assertRequirementOpenApi(
  requirement: Requirement<unknown, never>,
  context: string,
): void {
  const { openapi } = requirement;
  if (openapi === undefined) {
    return;
  }
  const subject = `${context} requirement "${requirement.name}"`;
  if (!isRecordValue(openapi)) {
    throw new TypeError(`${subject} declares OpenAPI options outside an object`);
  }
  for (const key of Object.keys(openapi)) {
    if (
      key !== "description" &&
      key !== "headerParameter" &&
      key !== "responses" &&
      key !== "securityScheme"
    ) {
      throw new Error(
        `${subject} declares OpenAPI options with the unknown field "${key}": known fields are description, headerParameter, responses, securityScheme`,
      );
    }
  }
  if (
    openapi.description !== undefined &&
    (typeof openapi.description !== "string" || openapi.description === "")
  ) {
    const message = `${subject} declares an OpenAPI description that is not a non-empty string`;
    if (typeof openapi.description !== "string") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  if (openapi.headerParameter !== undefined) {
    const header = openapi.headerParameter as Record<string, unknown>;
    if (!isRecordValue(header)) {
      throw new TypeError(`${subject} declares an OpenAPI header parameter outside an object`);
    }
    for (const key of Object.keys(header)) {
      if (key !== "name" && key !== "required") {
        throw new Error(
          `${subject} declares an OpenAPI header parameter with the unknown field "${key}": known fields are name, required`,
        );
      }
    }
    if (typeof header.name !== "string" || !/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u.test(header.name)) {
      throw new Error(
        `${subject} declares an OpenAPI header parameter with an invalid name: ${String(header.name)}`,
      );
    }
    if (header.required !== undefined && typeof header.required !== "boolean") {
      throw new TypeError(
        `${subject} declares an OpenAPI header parameter with a required flag that is not a boolean`,
      );
    }
  }
  if (openapi.securityScheme !== undefined) {
    const declared = openapi.securityScheme as Record<string, unknown>;
    if (!isRecordValue(declared)) {
      throw new TypeError(`${subject} declares an OpenAPI security scheme outside an object`);
    }
    for (const key of Object.keys(declared)) {
      if (key !== "name" && key !== "scheme") {
        throw new Error(
          `${subject} declares an OpenAPI security scheme with the unknown field "${key}": known fields are name, scheme`,
        );
      }
    }
    if (typeof declared.name !== "string" || !/^[A-Za-z][A-Za-z0-9._-]*$/u.test(declared.name)) {
      throw new Error(
        `${subject} declares an OpenAPI security scheme name outside the scheme name shape: ${String(declared.name)}`,
      );
    }
    const { scheme } = declared;
    if (!isRecordValue(scheme) || typeof scheme.type !== "string" || scheme.type === "") {
      throw new Error(`${subject} declares an OpenAPI security scheme without a type`);
    }
  }
  if (openapi.responses !== undefined) {
    assertDeclaredResponses(
      openapi.responses as never,
      `requirement "${requirement.name}" error responses`,
      context,
    );
  }
}
