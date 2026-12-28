import type { FileValue, SchemaDescription } from "./description.ts";
import { mediaEssence } from "./media-type.ts";
import {
  assertLengthOrder,
  booleanSchema,
  coerceBooleanSchema,
  coerceNumberSchema,
  dateSchema,
  emailSchema,
  literalSchema,
  nullSchema,
  numberSchema,
  stringSchema,
  type ArrayOptions,
} from "./primitives.ts";
import {
  appendIssues,
  fieldName,
  issueFor,
  makeSchema,
  MAX_ISSUES,
  setOwn,
  type Infer as InferSchema,
  type InputOf,
  type Issue,
  type OptionalSchema,
  type Result,
  type Schema,
} from "./schema.ts";

export type { ArrayOptions, NumberOptions, StringOptions } from "./primitives.ts";

const MEDIA_TYPE = /^[!#$%&'*+\-.^_`|~0-9a-z]+\/[!#$%&'*+\-.^_`|~0-9a-z]+$/u;

export interface FileOptions {
  readonly maxSize?: number;
  readonly types?: readonly string[];
}

function declaredFileTypes(types: readonly string[] | undefined): readonly string[] | undefined {
  if (types === undefined) {
    return undefined;
  }
  if (types.length === 0) {
    throw new Error("v.file types must declare at least one media type");
  }
  const normalized: string[] = [];
  for (const declared of types) {
    const essence = mediaEssence(declared);
    if (!MEDIA_TYPE.test(essence) || essence.endsWith("/*")) {
      throw new Error(
        `v.file types entry ${JSON.stringify(declared)} must be a concrete media type such as "image/png"`,
      );
    }
    if (!normalized.includes(essence)) {
      normalized.push(essence);
    }
  }
  return normalized;
}

function isFileValue(value: unknown): value is FileValue {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.name === "string" &&
    typeof record.type === "string" &&
    Number.isInteger(record.size) &&
    (record.size as number) >= 0 &&
    typeof record.arrayBuffer === "function" &&
    typeof record.text === "function"
  );
}

function fileSchema(options: FileOptions = {}): Schema<FileValue, FileValue> {
  if (
    options.maxSize !== undefined &&
    (!Number.isInteger(options.maxSize) || options.maxSize < 0)
  ) {
    throw new Error("v.file maxSize must be a non-negative integer");
  }
  const { maxSize } = options;
  const types = declaredFileTypes(options.types);
  return makeSchema<FileValue, FileValue>(
    (value, path) => {
      const field = fieldName(path);
      if (!isFileValue(value)) {
        return { issues: [issueFor(path, "not_a_file", { field })], ok: false };
      }
      let issues: Issue[] = [];
      if (maxSize !== undefined && value.size > maxSize) {
        issues = appendIssues(issues, [issueFor(path, "file_too_large", { field, maxSize })]);
      }
      if (types !== undefined && !types.includes(mediaEssence(value.type))) {
        issues = appendIssues(issues, [
          issueFor(path, "invalid_file_type", { field, types: types.join(", ") }),
        ]);
      }
      return issues.length === 0 ? { ok: true, value } : { issues, ok: false };
    },
    {
      kind: "file",
      ...(maxSize === undefined ? {} : { maxSize }),
      ...(types === undefined ? {} : { types }),
    },
  );
}

type DescriptionOf<S> =
  S extends Schema<unknown, unknown, infer Description> ? Description : SchemaDescription;

function optionalSchema<Output, Input, Description extends SchemaDescription>(
  inner: Schema<Output, Input, Description>,
): OptionalSchema<Output, Input, { inner: Description; kind: "optional" }> {
  const description =
    inner.description === undefined
      ? undefined
      : ({ inner: inner.description, kind: "optional" } as const);
  return {
    ...makeSchema<Output | undefined, Input | undefined, { inner: Description; kind: "optional" }>(
      (value, path) => (value === undefined ? { ok: true, value } : inner.runAt(value, path)),
      description,
    ),
    isOptional: true,
  };
}

function arraySchema<Output, Input, Description extends SchemaDescription>(
  item: Schema<Output, Input, Description>,
  options: ArrayOptions = {},
): Schema<
  Output[],
  unknown extends Input ? Output[] : Input[],
  { item: Description; kind: "array"; maxLength?: number; minLength?: number }
> {
  assertLengthOrder("v.array", options);
  const { maxLength, minLength } = options;
  const description =
    item.description === undefined
      ? undefined
      : {
          item: item.description,
          kind: "array" as const,
          ...(minLength === undefined ? {} : { minLength }),
          ...(maxLength === undefined ? {} : { maxLength }),
        };
  return makeSchema<
    Output[],
    unknown extends Input ? Output[] : Input[],
    { item: Description; kind: "array"; maxLength?: number; minLength?: number }
  >((value, path) => {
    const field = fieldName(path);
    if (!Array.isArray(value)) {
      return { issues: [issueFor(path, "not_an_array", { field })], ok: false };
    }
    let issues: Issue[] = [];
    if (minLength !== undefined && value.length < minLength) {
      issues = appendIssues(issues, [issueFor(path, "array_too_short", { field, minLength })]);
    }
    if (maxLength !== undefined && value.length > maxLength) {
      issues = appendIssues(issues, [issueFor(path, "array_too_long", { field, maxLength })]);
    }
    const output: Output[] = [];
    for (const [index, entry] of value.entries()) {
      if (issues.length >= MAX_ISSUES) {
        break;
      }
      const result = item.runAt(entry, [...path, index]);
      if (result.ok) {
        output.push(result.value);
      } else {
        issues = appendIssues(issues, result.issues);
      }
    }
    return issues.length === 0 ? { ok: true, value: output } : { issues, ok: false };
  }, description);
}

type OptionalKeys<Shape> = {
  [K in keyof Shape]: Shape[K] extends OptionalSchema<unknown, unknown> ? K : never;
}[keyof Shape];

type RequiredKeys<Shape> = Exclude<keyof Shape, OptionalKeys<Shape>>;

type OptionalOutput<S> = S extends OptionalSchema<infer Output, unknown> ? Output : never;

type OptionalInput<S> = S extends OptionalSchema<unknown, infer Input> ? Input : never;

export type ObjectOutput<Shape> = { [K in RequiredKeys<Shape>]: InferSchema<Shape[K]> } & {
  [K in OptionalKeys<Shape>]?: OptionalOutput<Shape[K]>;
};

export type ObjectInput<Shape> = { [K in RequiredKeys<Shape>]: InputOf<Shape[K]> } & {
  [K in OptionalKeys<Shape>]?: OptionalInput<Shape[K]>;
};

function objectDescription(
  entries: readonly (readonly [string, Schema<unknown>])[],
): SchemaDescription | undefined {
  const shape: Record<string, SchemaDescription> = {};
  for (const [key, field] of entries) {
    if (field.description === undefined) {
      return undefined;
    }
    setOwn(shape, key, field.description);
  }
  return { kind: "object", shape };
}

function objectSchema<const Shape extends Record<string, Schema<unknown>>>(
  shape: Shape,
): Schema<
  ObjectOutput<Shape>,
  ObjectInput<Shape>,
  { kind: "object"; shape: { [Key in keyof Shape]: DescriptionOf<Shape[Key]> } }
> {
  const prototype: unknown = Object.getPrototypeOf(shape);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(
      "v.object shape must be a plain object literal: a shape with a custom prototype hides fields from the declaration",
    );
  }
  const entries = Object.entries<Schema<unknown>>(shape);
  return makeSchema<
    ObjectOutput<Shape>,
    ObjectInput<Shape>,
    { kind: "object"; shape: { [Key in keyof Shape]: DescriptionOf<Shape[Key]> } }
  >(
    (value, path) => {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return {
          issues: [issueFor(path, "not_an_object", { field: fieldName(path) })],
          ok: false,
        };
      }
      const record = value as Record<string, unknown>;
      const output: Record<string, unknown> = {};
      let issues: Issue[] = [];
      for (const [key, field] of entries) {
        if (issues.length >= MAX_ISSUES) {
          break;
        }
        const raw = Object.hasOwn(record, key) ? record[key] : undefined;
        if (raw === undefined) {
          if (field.isOptional !== true) {
            issues = appendIssues(issues, [issueFor([...path, key], "required", { field: key })]);
          }
        } else {
          const result: Result<unknown> = field.runAt(raw, [...path, key]);
          if (result.ok) {
            setOwn(output, key, result.value);
          } else {
            issues = appendIssues(issues, result.issues);
          }
        }
      }
      return issues.length === 0
        ? { ok: true, value: output as ObjectOutput<Shape> }
        : { issues, ok: false };
    },
    objectDescription(entries) as
      | { kind: "object"; shape: { [Key in keyof Shape]: DescriptionOf<Shape[Key]> } }
      | undefined,
  );
}

function unionSchema<const Members extends readonly Schema<unknown>[]>(
  members: Members,
): Schema<InferSchema<Members[number]>, InputOf<Members[number]>> {
  if (members.length === 0) {
    throw new Error("v.union must declare at least one member schema");
  }
  const snapshot = [...members];
  const options: SchemaDescription[] = [];
  let described = true;
  for (const member of snapshot) {
    if (member.description === undefined) {
      described = false;
    } else {
      options.push(member.description);
    }
  }
  return makeSchema<InferSchema<Members[number]>, InputOf<Members[number]>>(
    (value, path) => {
      for (const member of snapshot) {
        const result = member.runAt(value, path);
        if (result.ok) {
          return { ok: true, value: result.value as InferSchema<Members[number]> };
        }
      }
      return {
        issues: [issueFor(path, "no_union_match", { field: fieldName(path) })],
        ok: false,
      };
    },
    described ? { kind: "union", options } : undefined,
  );
}

export const v = {
  array: arraySchema,
  boolean: booleanSchema,
  coerce: {
    boolean: coerceBooleanSchema,
    number: coerceNumberSchema,
  },
  date: dateSchema,
  email: emailSchema,
  file: fileSchema,
  literal: literalSchema,
  null: nullSchema,
  number: numberSchema,
  object: objectSchema,
  optional: optionalSchema,
  string: stringSchema,
  union: unionSchema,
};

export namespace v {
  export type Infer<S> = InferSchema<S>;
}
