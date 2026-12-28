import type { SchemaDescription } from "@kamski-js/validation";
import { isRecord } from "./shared.ts";

const DESCRIPTION_KINDS = new Set([
  "array",
  "boolean",
  "coerce-boolean",
  "coerce-number",
  "file",
  "literal",
  "null",
  "number",
  "object",
  "optional",
  "reference",
  "string",
  "union",
]);

export function schemaDescriptionOf(schema: unknown): SchemaDescription | undefined {
  if ((typeof schema !== "object" || schema === null) && typeof schema !== "function") {
    return undefined;
  }
  const { description } = schema as { description?: unknown };
  if (!isRecord(description) || typeof description.kind !== "string") {
    return undefined;
  }
  if (!DESCRIPTION_KINDS.has(description.kind)) {
    return undefined;
  }
  return description as SchemaDescription;
}

export function referenceCollectionsOf(description: SchemaDescription | undefined): string[] {
  const found: string[] = [];
  const visit = (current: SchemaDescription | undefined): void => {
    if (current === undefined) {
      return;
    }
    if (current.kind === "reference") {
      if (!found.includes(current.collection)) {
        found.push(current.collection);
      }
    } else if (current.kind === "object") {
      for (const field of Object.values(current.shape)) {
        visit(field);
      }
    } else if (current.kind === "array") {
      visit(current.item);
    } else if (current.kind === "optional") {
      visit(current.inner);
    } else if (current.kind === "union") {
      for (const option of current.options) {
        visit(option);
      }
    }
  };
  visit(description);
  return found;
}

export interface CollectedReference {
  collection: string;
  id: string;
  path: (number | string)[];
}

export function collectReferences(
  description: SchemaDescription | undefined,
  value: unknown,
  path: (number | string)[] = [],
): CollectedReference[] {
  if (description === undefined) {
    return [];
  }
  if (description.kind === "reference") {
    if (
      isRecord(value) &&
      value.collection === description.collection &&
      typeof value.id === "string"
    ) {
      return [{ collection: value.collection, id: value.id, path: [...path] }];
    }
    return [];
  }
  if (description.kind === "object") {
    if (!isRecord(value)) {
      return [];
    }
    return Object.entries(description.shape).flatMap(([key, field]) =>
      key in value ? collectReferences(field, value[key], [...path, key]) : [],
    );
  }
  if (description.kind === "array") {
    if (!Array.isArray(value)) {
      return [];
    }
    return value.flatMap((entry, index) =>
      collectReferences(description.item, entry, [...path, index]),
    );
  }
  if (description.kind === "optional") {
    return value === undefined ? [] : collectReferences(description.inner, value, path);
  }
  if (description.kind === "union") {
    const seen = new Set<string>();
    const found: CollectedReference[] = [];
    for (const option of description.options) {
      for (const reference of collectReferences(option, value, path)) {
        const key = JSON.stringify(reference);
        if (!seen.has(key)) {
          seen.add(key);
          found.push(reference);
        }
      }
    }
    return found;
  }
  return [];
}

interface EntryIssue {
  message: string;
  path: (number | string)[];
}

function formatPath(path: readonly (number | string)[]): string {
  let formatted = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      formatted += `[${segment}]`;
    } else {
      formatted += formatted === "" ? segment : `.${segment}`;
    }
  }
  return formatted;
}

function normalizePath(raw: unknown): (number | string)[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const path: (number | string)[] = [];
  for (const segment of raw) {
    if (typeof segment === "string" || typeof segment === "number") {
      path.push(segment);
    } else if (
      isRecord(segment) &&
      (typeof segment.key === "string" || typeof segment.key === "number")
    ) {
      path.push(segment.key);
    }
  }
  return path;
}

function normalizeIssues(raw: readonly unknown[]): EntryIssue[] {
  return raw.map((issue) => {
    if (typeof issue === "string") {
      return { message: issue, path: [] };
    }
    if (isRecord(issue) && typeof issue.message === "string") {
      return { message: issue.message, path: normalizePath(issue.path) };
    }
    return { message: String(issue), path: [] };
  });
}

function unknownKeyIssues(
  description: SchemaDescription | undefined,
  value: unknown,
  path: (number | string)[],
): EntryIssue[] {
  if (description === undefined) {
    return [];
  }
  if (description.kind === "object") {
    if (!isRecord(value)) {
      return [];
    }
    const issues: EntryIssue[] = [];
    for (const key of Object.keys(value)) {
      if (!(key in description.shape)) {
        issues.push({ message: `unknown field "${key}"`, path: [...path, key] });
      }
    }
    for (const [key, field] of Object.entries(description.shape)) {
      if (key in value) {
        issues.push(...unknownKeyIssues(field, value[key], [...path, key]));
      }
    }
    return issues;
  }
  if (description.kind === "array" && Array.isArray(value)) {
    return value.flatMap((entry, index) =>
      unknownKeyIssues(description.item, entry, [...path, index]),
    );
  }
  if (description.kind === "optional" && value !== undefined) {
    return unknownKeyIssues(description.inner, value, path);
  }
  return [];
}

function jsonIssues(
  value: unknown,
  path: (number | string)[],
  ancestors: Set<object>,
): EntryIssue[] {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return [];
  }
  if (typeof value === "number") {
    return Number.isFinite(value)
      ? []
      : [{ message: "schema output must be JSON data (got a non-finite number)", path }];
  }
  if (typeof value !== "object") {
    return [{ message: `schema output must be JSON data (got ${typeof value})`, path }];
  }
  if (ancestors.has(value)) {
    return [
      {
        message: "schema output must be JSON data without circular references",
        path,
      },
    ];
  }
  const prototype = Object.getPrototypeOf(value) as unknown;
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) {
    return [
      {
        message: `schema output must be JSON data (got ${value.constructor.name})`,
        path,
      },
    ];
  }
  ancestors.add(value);
  const issues = Array.isArray(value)
    ? value.flatMap((entry, index) => jsonIssues(entry, [...path, index], ancestors))
    : Object.entries(value).flatMap(([key, entry]) => jsonIssues(entry, [...path, key], ancestors));
  ancestors.delete(value);
  return issues;
}

function throwIssues(collection: string, file: string, issues: readonly EntryIssue[]): never {
  const lines = issues.map((issue) => {
    const path = formatPath(issue.path);
    return path === "" ? `  ${file}: ${issue.message}` : `  ${file}: ${path}: ${issue.message}`;
  });
  throw new Error(
    `kamski content: collection "${collection}" entry failed validation:\n${lines.join("\n")}`,
  );
}

export function validateEntryData(args: {
  collection: string;
  file: string;
  schema: unknown;
  value: unknown;
}): Record<string, unknown> {
  const { collection, file, schema, value } = args;
  const schemaRecord =
    (typeof schema === "object" && schema !== null) || typeof schema === "function"
      ? (schema as Record<string, unknown>)
      : null;
  let output: unknown;
  let issues: EntryIssue[] = [];
  if (schemaRecord !== null && typeof schemaRecord.runAt === "function") {
    const result = (schemaRecord.runAt as (input: unknown, path: unknown[]) => unknown)(value, []);
    if (!isRecord(result) || typeof result.ok !== "boolean") {
      throw new Error(
        `kamski content: collection "${collection}" schema returned an invalid validation result for ${file}`,
      );
    }
    if (result.ok) {
      output = result.value;
    } else {
      issues = Array.isArray(result.issues) ? normalizeIssues(result.issues) : [];
      if (issues.length === 0) {
        throw new Error(`kamski content: collection "${collection}" entry failed validation:\n`);
      }
    }
  } else {
    const standard = schemaRecord?.["~standard"];
    const validate =
      isRecord(standard) && typeof standard.validate === "function"
        ? (standard.validate as (input: unknown, path: unknown[]) => unknown)
        : null;
    if (validate === null) {
      throw new Error(
        `kamski content: collection "${collection}" schema must be a v.* schema or a Standard Schema validator`,
      );
    }
    const result = validate(value, []);
    if (result instanceof Promise) {
      throw new TypeError(
        `kamski content: collection "${collection}" schema validates asynchronously: content schemas must validate synchronously`,
      );
    }
    if (!isRecord(result)) {
      throw new Error(
        `kamski content: collection "${collection}" schema returned an invalid Standard Schema result for ${file}`,
      );
    }
    if (Array.isArray(result.issues) && result.issues.length > 0) {
      issues = normalizeIssues(result.issues);
    } else if ("value" in result) {
      output = result.value;
    } else {
      throw new Error(
        `kamski content: collection "${collection}" schema returned an invalid Standard Schema result for ${file}`,
      );
    }
  }
  const unknown = unknownKeyIssues(schemaDescriptionOf(schema), value, []);
  const allIssues = [...issues, ...unknown];
  if (allIssues.length > 0) {
    throwIssues(collection, file, allIssues);
  }
  const prototype =
    typeof output === "object" && output !== null
      ? (Object.getPrototypeOf(output) as unknown)
      : undefined;
  if (
    !isRecord(output) ||
    Array.isArray(output) ||
    (prototype !== Object.prototype && prototype !== null)
  ) {
    throw new Error(
      `kamski content: collection "${collection}" entry data must be an object (${file})`,
    );
  }
  const outputIssues = jsonIssues(output, [], new Set());
  if (outputIssues.length > 0) {
    throwIssues(collection, file, outputIssues);
  }
  return output;
}
