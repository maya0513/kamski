import type { SchemaDescription } from "@kamski-js/backend";

type PathSegment = string | number;

interface ValidationIssue {
  path: PathSegment[];
  message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function formatFieldPath(path: readonly PathSegment[]): string {
  let out = "";
  for (const segment of path) {
    if (typeof segment === "number") {
      out += `[${segment}]`;
    } else {
      out += out === "" ? segment : `.${segment}`;
    }
  }
  return out;
}

function issueLine(file: string, issue: ValidationIssue): string {
  const field = formatFieldPath(issue.path);
  return field === "" ? `${file}: ${issue.message}` : `${file}: ${field}: ${issue.message}`;
}

function validationError(file: string, collection: string, issues: ValidationIssue[]): Error {
  const lines = issues.map((issue) => `  ${issueLine(file, issue)}`);
  return new Error(
    `kamski content: collection "${collection}" entry failed validation:\n${lines.join("\n")}`,
  );
}

function unknownKeyIssues(
  description: SchemaDescription,
  value: unknown,
  path: PathSegment[],
): ValidationIssue[] {
  if (description.kind === "optional") {
    return value === undefined ? [] : unknownKeyIssues(description.inner, value, path);
  }
  if (description.kind === "array") {
    if (!Array.isArray(value)) {
      return [];
    }
    return value.flatMap((item, index) =>
      unknownKeyIssues(description.item, item, [...path, index]),
    );
  }
  if (description.kind !== "object" || !isRecord(value)) {
    return [];
  }
  const issues: ValidationIssue[] = [];
  for (const key of Object.keys(value)) {
    const field = description.shape[key];
    if (field === undefined) {
      issues.push({
        path: [...path, key],
        message: `unknown field "${key}" is not declared in the collection schema`,
      });
    } else {
      issues.push(...unknownKeyIssues(field, value[key], [...path, key]));
    }
  }
  return issues;
}

function serializableIssues(
  value: unknown,
  path: PathSegment[],
  seen: Set<object>,
): ValidationIssue[] {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isFinite(value))
  ) {
    return [];
  }
  if (typeof value !== "object") {
    return [
      {
        path,
        message: `schema output must be JSON data (string, number, boolean, null, array, or plain object), got ${typeof value}`,
      },
    ];
  }
  if (seen.has(value)) {
    return [{ path, message: "schema output must be JSON data without circular references" }];
  }
  seen.add(value);
  const issues = serializableChildIssues(value, path, seen);
  seen.delete(value);
  return issues;
}

function serializableChildIssues(
  value: object,
  path: PathSegment[],
  seen: Set<object>,
): ValidationIssue[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => serializableIssues(item, [...path, index], seen));
  }
  if (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) {
    return Object.entries(value).flatMap(([key, child]) =>
      serializableIssues(child, [...path, key], seen),
    );
  }
  return [
    {
      path,
      message:
        "schema output must be JSON data (string, number, boolean, null, array, or plain object)",
    },
  ];
}

function standardIssuePath(path: unknown): PathSegment[] {
  if (!Array.isArray(path)) {
    return [];
  }
  const segments: PathSegment[] = [];
  for (const segment of path) {
    if (typeof segment === "string" || typeof segment === "number") {
      segments.push(segment);
    } else if (
      isRecord(segment) &&
      (typeof segment.key === "string" || typeof segment.key === "number")
    ) {
      segments.push(segment.key);
    }
  }
  return segments;
}

interface SchemaRunArgs {
  schema: unknown;
  value: unknown;
  file: string;
  collection: string;
}

function isCallable(value: unknown): value is (input: unknown, path: PathSegment[]) => unknown {
  return typeof value === "function";
}

function runStandardSchema(args: SchemaRunArgs): unknown {
  const { collection, file, schema, value } = args;
  const standard: unknown = isRecord(schema) ? schema["~standard"] : undefined;
  const validate: unknown = isRecord(standard) ? standard.validate : undefined;
  if (!isCallable(validate)) {
    throw new TypeError(
      `kamski content: collection "${collection}" schema must be a v.* schema or a Standard Schema validator`,
    );
  }
  const result = validate(value, []);
  if (result instanceof Promise) {
    throw new TypeError(
      `kamski content: collection "${collection}" schema in ${file} validates asynchronously: content schemas must validate synchronously at build time`,
    );
  }
  if (!isRecord(result)) {
    throw new Error(
      `kamski content: collection "${collection}" schema returned an invalid Standard Schema result for ${file}`,
    );
  }
  if (Array.isArray(result.issues) && result.issues.length > 0) {
    const issues = result.issues.map((issue): ValidationIssue => {
      if (isRecord(issue) && typeof issue.message === "string") {
        return { path: standardIssuePath(issue.path), message: issue.message };
      }
      return { path: [], message: String(issue) };
    });
    throw validationError(file, collection, issues);
  }
  if (!("value" in result)) {
    throw new Error(
      `kamski content: collection "${collection}" schema returned an invalid Standard Schema result for ${file}`,
    );
  }
  return result.value;
}

interface KamskiSchemaLike {
  runAt(input: unknown, path: PathSegment[]): unknown;
}

function isKamskiSchema(schema: unknown): schema is KamskiSchemaLike {
  return isRecord(schema) && isCallable(schema.runAt);
}

function runKamskiSchema(args: SchemaRunArgs & { schema: KamskiSchemaLike }): unknown {
  const { collection, file, schema, value } = args;
  const result = schema.runAt(value, []);
  if (!isRecord(result) || typeof result.ok !== "boolean") {
    throw new Error(
      `kamski content: collection "${collection}" schema returned an invalid validation result for ${file}`,
    );
  }
  if (!result.ok) {
    const rawIssues = Array.isArray(result.issues) ? result.issues : [];
    const issues = rawIssues.map((issue): ValidationIssue => {
      if (isRecord(issue) && typeof issue.message === "string") {
        return { path: standardIssuePath(issue.path), message: issue.message };
      }
      return { path: [], message: String(issue) };
    });
    throw validationError(file, collection, issues);
  }
  return result.value;
}

const DESCRIPTION_KINDS = new Set([
  "string",
  "number",
  "boolean",
  "null",
  "literal",
  "file",
  "reference",
  "coerce-boolean",
  "coerce-number",
  "optional",
  "array",
  "object",
  "union",
]);

function isSchemaDescription(value: unknown): value is SchemaDescription {
  return isRecord(value) && typeof value.kind === "string" && DESCRIPTION_KINDS.has(value.kind);
}

export function schemaDescriptionOf(schema: unknown): SchemaDescription | undefined {
  if (!isRecord(schema) && typeof schema !== "function") {
    return undefined;
  }
  const description: unknown = Reflect.get(schema, "description");
  return isSchemaDescription(description) ? description : undefined;
}

export function validateEntryData(args: {
  collection: string;
  file: string;
  schema: unknown;
  value: unknown;
}): Record<string, unknown> {
  const { collection, file, schema, value } = args;
  const description = schemaDescriptionOf(schema);
  if (description !== undefined) {
    const unknown = unknownKeyIssues(description, value, []);
    if (unknown.length > 0) {
      throw validationError(file, collection, unknown);
    }
  }
  const runArgs: SchemaRunArgs = { collection, file, schema, value };
  const output = isKamskiSchema(schema)
    ? runKamskiSchema({ ...runArgs, schema })
    : runStandardSchema(runArgs);
  if (!isRecord(output)) {
    throw validationError(file, collection, [
      { path: [], message: "entry data must be an object produced by the collection schema" },
    ]);
  }
  const serializable = serializableIssues(output, [], new Set());
  if (serializable.length > 0) {
    throw validationError(file, collection, serializable);
  }
  return output;
}

export interface CollectedReference {
  collection: string;
  id: string;
  path: PathSegment[];
}

export function referenceCollectionsOf(description: SchemaDescription | undefined): string[] {
  if (description === undefined) {
    return [];
  }
  if (description.kind === "reference") {
    return [description.collection];
  }
  if (description.kind === "optional") {
    return referenceCollectionsOf(description.inner);
  }
  if (description.kind === "array") {
    return referenceCollectionsOf(description.item);
  }
  if (description.kind === "object") {
    return Object.values(description.shape).flatMap((field) => referenceCollectionsOf(field));
  }
  if (description.kind === "union") {
    return description.options.flatMap((option) => referenceCollectionsOf(option));
  }
  return [];
}

function dedupeReferences(found: CollectedReference[]): CollectedReference[] {
  const seen = new Set<string>();
  return found.filter((reference) => {
    const key = `${reference.collection}\n${reference.id}\n${formatFieldPath(reference.path)}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export function collectReferences(
  description: SchemaDescription | undefined,
  value: unknown,
  path: PathSegment[] = [],
): CollectedReference[] {
  if (description === undefined || value === undefined) {
    return [];
  }
  if (description.kind === "reference") {
    if (
      isRecord(value) &&
      value.collection === description.collection &&
      typeof value.id === "string"
    ) {
      return [{ collection: description.collection, id: value.id, path }];
    }
    return [];
  }
  if (description.kind === "optional") {
    return collectReferences(description.inner, value, path);
  }
  if (description.kind === "array") {
    return Array.isArray(value)
      ? value.flatMap((item, index) => collectReferences(description.item, item, [...path, index]))
      : [];
  }
  if (description.kind === "object") {
    return isRecord(value)
      ? Object.entries(description.shape).flatMap(([key, field]) =>
          collectReferences(field, value[key], [...path, key]),
        )
      : [];
  }
  if (description.kind === "union") {
    return dedupeReferences(
      description.options.flatMap((option) => collectReferences(option, value, path)),
    );
  }
  return [];
}
