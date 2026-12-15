import type { SchemaDescription } from "@kamski-js/validation";
import { isRecord } from "@kamski-js/core/internal";

type PathSegment = string | number;

interface ValidationIssue {
  path: PathSegment[];
  message: string;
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

function unknownKeyIssues(description: SchemaDescription, value: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const visit = (desc: SchemaDescription, current: unknown, path: PathSegment[]): void => {
    if (desc.kind === "optional") {
      if (current !== undefined) {
        visit(desc.inner, current, path);
      }
      return;
    }
    if (desc.kind === "array") {
      if (Array.isArray(current)) {
        for (const [index, item] of current.entries()) {
          path.push(index);
          visit(desc.item, item, path);
          path.pop();
        }
      }
      return;
    }
    if (desc.kind !== "object" || !isRecord(current)) {
      return;
    }
    for (const key of Object.keys(current)) {
      const field = desc.shape[key];
      if (field === undefined) {
        issues.push({
          path: [...path, key],
          message: `unknown field "${key}" is not declared in the collection schema: declared fields are ${Object.keys(desc.shape).join(", ")}`,
        });
      } else {
        path.push(key);
        visit(field, current[key], path);
        path.pop();
      }
    }
  };
  visit(description, value, []);
  return issues;
}

function serializableIssues(value: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [],
    seen = new Set<object>();
  const visit = (current: unknown, path: PathSegment[]): void => {
    if (
      current === null ||
      typeof current === "string" ||
      typeof current === "boolean" ||
      (typeof current === "number" && Number.isFinite(current))
    ) {
      return;
    }
    if (typeof current !== "object") {
      issues.push({
        path: [...path],
        message: `schema output must be JSON data (string, number, boolean, null, array, or plain object), got ${typeof current}`,
      });
      return;
    }
    if (seen.has(current)) {
      issues.push({
        path: [...path],
        message: "schema output must be JSON data without circular references",
      });
      return;
    }
    seen.add(current);
    visitChildren(current, path);
    seen.delete(current);
  };
  const visitChildren = (current: object, path: PathSegment[]): void => {
    if (Array.isArray(current)) {
      for (const [index, item] of current.entries()) {
        path.push(index);
        visit(item, path);
        path.pop();
      }
      return;
    }
    const prototype: unknown = Object.getPrototypeOf(current);
    if (isRecord(current) && (prototype === Object.prototype || prototype === null)) {
      for (const key of Object.keys(current)) {
        path.push(key);
        visit(current[key], path);
        path.pop();
      }
      return;
    }
    issues.push({
      path: [...path],
      message:
        "schema output must be JSON data (string, number, boolean, null, array, or plain object)",
    });
  };
  visit(value, []);
  return issues;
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

function issuesFrom(rawIssues: readonly unknown[]): ValidationIssue[] {
  return rawIssues.map((issue): ValidationIssue => {
    if (isRecord(issue) && typeof issue.message === "string") {
      return { path: standardIssuePath(issue.path), message: issue.message };
    }
    return { path: [], message: String(issue) };
  });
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
    throw validationError(file, collection, issuesFrom(result.issues));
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
    throw validationError(file, collection, issuesFrom(rawIssues));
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
    const unknown = unknownKeyIssues(description, value);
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
  const serializable = serializableIssues(output);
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
  return [...new Set(referenceCollections(description))];
}

function referenceCollections(description: SchemaDescription | undefined): string[] {
  if (description === undefined) {
    return [];
  }
  if (description.kind === "reference") {
    return [description.collection];
  }
  if (description.kind === "optional") {
    return referenceCollections(description.inner);
  }
  if (description.kind === "array") {
    return referenceCollections(description.item);
  }
  if (description.kind === "object") {
    return Object.values(description.shape).flatMap((field) => referenceCollections(field));
  }
  if (description.kind === "union") {
    return description.options.flatMap((option) => referenceCollections(option));
  }
  return [];
}

function dedupeReferences(found: CollectedReference[], out: CollectedReference[]): void {
  const seen = new Set<string>();
  for (const reference of found) {
    const key = `${reference.collection}\n${reference.id}\n${formatFieldPath(reference.path)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(reference);
    }
  }
}

export function collectReferences(
  description: SchemaDescription | undefined,
  value: unknown,
  initialPath: PathSegment[] = [],
): CollectedReference[] {
  const found: CollectedReference[] = [],
    path = [...initialPath];
  const visit = (desc: SchemaDescription | undefined, current: unknown): void => {
    if (desc === undefined || current === undefined) {
      return;
    }
    if (desc.kind === "reference") {
      if (
        isRecord(current) &&
        current.collection === desc.collection &&
        typeof current.id === "string"
      ) {
        found.push({ collection: desc.collection, id: current.id, path: [...path] });
      }
      return;
    }
    if (desc.kind === "optional") {
      visit(desc.inner, current);
      return;
    }
    if (desc.kind === "array") {
      if (Array.isArray(current)) {
        for (const [index, item] of current.entries()) {
          path.push(index);
          visit(desc.item, item);
          path.pop();
        }
      }
      return;
    }
    if (desc.kind === "object") {
      if (isRecord(current)) {
        for (const key of Object.keys(desc.shape)) {
          path.push(key);
          visit(desc.shape[key], current[key]);
          path.pop();
        }
      }
      return;
    }
    if (desc.kind === "union") {
      const start = found.length;
      for (const option of desc.options) {
        visit(option, current);
      }
      const deduped: CollectedReference[] = [];
      dedupeReferences(found.slice(start), deduped);
      found.splice(start, found.length - start, ...deduped);
    }
  };
  visit(description, value);
  return found;
}
