import { v, type Issue, type Schema, type SchemaDescription } from "@kamski-js/validation";
import { isRecord } from "../config-helpers.ts";
import { parsePattern } from "./route-pattern.ts";

export interface PageInputDeclaration {
  params?: Schema<Record<string, unknown>> | undefined;
  searchParams?: Schema<Record<string, unknown>> | undefined;
}

export type PageInputOutcome =
  | { kind: "invalid"; issues: Issue[] }
  | { kind: "notfound" }
  | { kind: "ok"; params: Record<string, unknown>; searchParams: Record<string, unknown> };

function isSchema(value: unknown): value is Schema<Record<string, unknown>> {
  return (
    isRecord(value) &&
    typeof Reflect.get(value, "run") === "function" &&
    typeof Reflect.get(value, "runAt") === "function"
  );
}

function described(
  pattern: string,
  field: "params" | "searchParams",
  schema: Schema<Record<string, unknown>>,
): SchemaDescription {
  const { description } = schema;
  if (description === undefined) {
    throw new Error(
      `page ${pattern} declares its ${field} schema without a description: the declaration rules for this position cannot be verified without a description; build the schema with the v.* builders or pass a description to makeSchema`,
    );
  }
  return description;
}

function containsFile(description: SchemaDescription): boolean {
  if (description.kind === "file") {
    return true;
  }
  if (description.kind === "array") {
    return containsFile(description.item);
  }
  if (description.kind === "object") {
    return Object.values(description.shape).some((field) => containsFile(field));
  }
  if (description.kind === "optional") {
    return containsFile(description.inner);
  }
  if (description.kind === "union") {
    return description.options.some((option) => containsFile(option));
  }
  return false;
}

function isStringLike(description: SchemaDescription): boolean {
  if (
    description.kind === "string" ||
    description.kind === "coerce-boolean" ||
    description.kind === "coerce-number" ||
    description.kind === "reference"
  ) {
    return true;
  }
  if (description.kind === "literal") {
    return typeof description.value === "string";
  }
  if (description.kind === "optional") {
    return isStringLike(description.inner);
  }
  if (description.kind === "union") {
    return description.options.every((option) => isStringLike(option));
  }
  return false;
}

function objectShape(
  pattern: string,
  field: "params" | "searchParams",
  schema: Schema<Record<string, unknown>>,
): Readonly<Record<string, SchemaDescription>> {
  const description = described(pattern, field, schema);
  if (description.kind !== "object") {
    throw new TypeError(
      `page ${pattern} must declare ${field} as an object schema naming its fields`,
    );
  }
  if (containsFile(description)) {
    throw new Error(`page ${pattern} declares v.file in ${field}: files arrive only in a body`);
  }
  return description.shape;
}

function assertParamsDeclaration(pattern: string, declaration: PageInputDeclaration): void {
  const segments = parsePattern(pattern).filter((segment) => segment.kind !== "static");
  const { params } = declaration;
  if (params === undefined) {
    if (segments.length > 0) {
      throw new Error(
        `page ${pattern} does not declare its path parameters in params: ${segments.map((segment) => segment.name).join(", ")}`,
      );
    }
    return;
  }
  if (!isSchema(params)) {
    throw new TypeError(`page ${pattern} must declare params as a schema`);
  }
  const shape = objectShape(pattern, "params", params);
  const declared = Object.keys(shape);
  const notDeclared = segments
    .map((segment) => segment.name)
    .filter((name) => !Object.hasOwn(shape, name));
  const notInPath = declared.filter((name) => !segments.some((segment) => segment.name === name));
  if (notDeclared.length > 0 || notInPath.length > 0) {
    const parts: string[] = [];
    if (notDeclared.length > 0) {
      parts.push(`not declared: ${notDeclared.join(", ")}`);
    }
    if (notInPath.length > 0) {
      parts.push(`not in the path: ${notInPath.join(", ")}`);
    }
    throw new Error(
      `page ${pattern} declares params fields that do not match its path parameters (${parts.join("; ")})`,
    );
  }
  for (const segment of segments) {
    const field = shape[segment.name] as SchemaDescription;
    if (segment.kind === "rest") {
      if (field.kind !== "array" || !isStringLike(field.item) || field.item.kind === "optional") {
        throw new Error(
          `page ${pattern} must declare params.${segment.name} as an array of string-like segment schemas for the rest segment [...${segment.name}]`,
        );
      }
    } else if (!isStringLike(field) || field.kind === "optional") {
      throw new Error(
        `page ${pattern} must declare params.${segment.name} as a string-like schema for the path segment [${segment.name}]`,
      );
    }
  }
}

function isSearchField(description: SchemaDescription): boolean {
  if (description.kind === "optional") {
    return isSearchField(description.inner);
  }
  if (description.kind === "array") {
    return isStringLike(description.item) && description.item.kind !== "optional";
  }
  return isStringLike(description);
}

function searchShape(
  pattern: string,
  declaration: PageInputDeclaration,
): Readonly<Record<string, SchemaDescription>> | null {
  const { searchParams } = declaration;
  if (searchParams === undefined) {
    return null;
  }
  if (!isSchema(searchParams)) {
    throw new TypeError(`page ${pattern} must declare searchParams as a schema`);
  }
  const shape = objectShape(pattern, "searchParams", searchParams);
  for (const [name, field] of Object.entries(shape)) {
    if (!isSearchField(field)) {
      throw new Error(
        `page ${pattern} must declare searchParams.${name} as a string-like schema or an array of string-like schemas`,
      );
    }
  }
  return shape;
}

export function assertPageInputDeclaration(
  pattern: string,
  declaration: PageInputDeclaration & { cache?: unknown; render?: unknown },
): void {
  assertParamsDeclaration(pattern, declaration);
  const shape = searchShape(pattern, declaration);
  if (shape !== null && declaration.render !== "server" && declaration.render !== "client") {
    throw new Error(
      `page ${pattern} declares searchParams but does not render on the server or in the browser: declare render "server" or "client"`,
    );
  }
  const { cache } = declaration;
  if (isRecord(cache) && Array.isArray(cache.varyQuery)) {
    for (const name of cache.varyQuery) {
      if (typeof name === "string" && (shape === null || !Object.hasOwn(shape, name))) {
        throw new Error(
          `page ${pattern} cache varyQuery names "${name}", which is not a declared searchParams field`,
        );
      }
    }
  }
}

function arrayFieldKeys(schema: Schema<Record<string, unknown>>): Set<string> {
  const keys = new Set<string>();
  const { description } = schema;
  if (description?.kind !== "object") {
    return keys;
  }
  for (const [name, field] of Object.entries(description.shape)) {
    const inner = field.kind === "optional" ? field.inner : field;
    if (inner.kind === "array") {
      keys.add(name);
    }
  }
  return keys;
}

function queryRecord(
  search: string,
  arrayKeys: ReadonlySet<string>,
): Record<string, string | string[]> {
  const record: Record<string, string | string[]> = {};
  const query = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  for (const [key, value] of query) {
    if (arrayKeys.has(key)) {
      const existing = record[key];
      if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        Object.defineProperty(record, key, {
          configurable: true,
          enumerable: true,
          value: [value],
          writable: true,
        });
      }
    } else if (!Object.hasOwn(record, key)) {
      Object.defineProperty(record, key, {
        configurable: true,
        enumerable: true,
        value,
        writable: true,
      });
    }
  }
  return record;
}

export function validatePageInput(
  declaration: PageInputDeclaration,
  rawParams: Record<string, string | string[]>,
  search: string,
): PageInputOutcome {
  let params: Record<string, unknown> = {};
  if (declaration.params !== undefined) {
    const result = declaration.params.runAt(rawParams, ["params"]);
    if (!result.ok) {
      return { kind: "notfound" };
    }
    params = result.value;
  }
  let searchParams: Record<string, unknown> = {};
  if (declaration.searchParams !== undefined) {
    const record = queryRecord(search, arrayFieldKeys(declaration.searchParams));
    const result = declaration.searchParams.runAt(record, ["searchParams"]);
    if (!result.ok) {
      return { issues: result.issues, kind: "invalid" };
    }
    searchParams = result.value;
  }
  return { kind: "ok", params, searchParams };
}

export function pageInputIssuesResponse(issues: readonly Issue[]): Response {
  return Response.json({ error: "validation_failed", issues }, { status: 400 });
}

export function markdownParamsSchema(pattern: string): Schema<Record<string, unknown>> | undefined {
  const segments = parsePattern(pattern).filter((segment) => segment.kind !== "static");
  if (segments.length === 0) {
    return undefined;
  }
  const shape: Record<string, Schema<unknown>> = {};
  for (const segment of segments) {
    Object.defineProperty(shape, segment.name, {
      configurable: true,
      enumerable: true,
      value: segment.kind === "rest" ? v.array(v.string()) : v.string(),
      writable: true,
    });
  }
  return v.object(shape) as Schema<Record<string, unknown>>;
}
