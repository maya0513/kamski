import { mediaEssence } from "./media-type.ts";
import { validationMessage } from "./messages.ts";
import {
  appendIssues,
  boolean,
  coerce,
  failure,
  fieldName,
  literal,
  makeSchema,
  MAX_ISSUES,
  nullSchema,
  number,
  setOwn,
  string,
  type Infer as SchemaInfer,
  type InferInput as SchemaInferInput,
  type Issue,
  type OptionalSchema,
  type PathSegment,
  type Result,
  type Schema,
  type StandardSchema,
  type FileOptions,
  type FileValue,
  type SchemaDescription,
} from "./schema.ts";

export function optional<S extends Schema<unknown>>(
  schema: S,
): OptionalSchema<SchemaInfer<S>, SchemaInferInput<S>> {
  const base = makeSchema<SchemaInfer<S> | undefined, SchemaInferInput<S> | undefined>(
    (value, path) => {
      if (value === undefined) {
        return { ok: true, value: undefined };
      }
      return schema.runAt(value, path) as Result<SchemaInfer<S> | undefined>;
    },
    schema.description === undefined ? undefined : { inner: schema.description, kind: "optional" },
  );
  return { ...base, isOptional: true };
}

export interface ArrayOptions {
  minLength?: number;
  maxLength?: number;
}

function assertArrayLengthOption(name: string, value: number | undefined): void {
  if (value !== undefined && (!Number.isInteger(value) || value < 0)) {
    throw new TypeError(`${name} must be a non-negative integer`);
  }
}

export function array<S extends Schema<unknown>>(
  item: S,
  options: ArrayOptions = {},
): StandardSchema<SchemaInfer<S>[], SchemaInferInput<S>[]> {
  const { maxLength, minLength } = options;
  assertArrayLengthOption("v.array minLength", minLength);
  assertArrayLengthOption("v.array maxLength", maxLength);
  if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) {
    throw new TypeError("v.array minLength must not exceed maxLength");
  }
  return makeSchema<SchemaInfer<S>[], SchemaInferInput<S>[]>(
    (value, path) => {
      if (!Array.isArray(value)) {
        return failure(path, "not_an_array", { field: fieldName(path) });
      }
      if (minLength !== undefined && value.length < minLength) {
        return failure(path, "array_too_short", { field: fieldName(path), minLength });
      }
      if (maxLength !== undefined && value.length > maxLength) {
        return failure(path, "array_too_long", { field: fieldName(path), maxLength });
      }
      const out: SchemaInfer<S>[] = [];
      let issues: Issue[] | null = null;
      const childPath: PathSegment[] = [...path, 0];
      for (let index = 0; index < value.length; index += 1) {
        childPath[path.length] = index;
        const result = item.runAt(value[index], childPath) as Result<SchemaInfer<S>>;
        if (result.ok) {
          out.push(result.value);
        } else {
          issues = appendIssues(issues, result.issues);
          if (issues.length >= MAX_ISSUES) {
            break;
          }
        }
      }
      return issues === null ? { ok: true, value: out } : { ok: false, issues };
    },
    item.description === undefined
      ? undefined
      : {
          item: item.description,
          kind: "array",
          ...(minLength === undefined ? {} : { minLength }),
          ...(maxLength === undefined ? {} : { maxLength }),
        },
  );
}

export type Shape = Record<string, Schema<unknown>>;

export type InferObject<Sh extends Shape> = {
  [K in keyof Sh as Sh[K] extends OptionalSchema<unknown> ? K : never]?: Exclude<
    SchemaInfer<Sh[K]>,
    undefined
  >;
} & {
  [K in keyof Sh as Sh[K] extends OptionalSchema<unknown> ? never : K]: SchemaInfer<Sh[K]>;
};

export type InferInputObject<Sh extends Shape> = {
  [K in keyof Sh as Sh[K] extends OptionalSchema<unknown> ? K : never]?: Exclude<
    SchemaInferInput<Sh[K]>,
    undefined
  >;
} & {
  [K in keyof Sh as Sh[K] extends OptionalSchema<unknown> ? never : K]: SchemaInferInput<Sh[K]>;
};

function objectDescription(
  entries: readonly [string, Schema<unknown>][],
): SchemaDescription | undefined {
  const shape: Record<string, SchemaDescription> = Object.create(null) as Record<
    string,
    SchemaDescription
  >;
  for (const [key, sub] of entries) {
    if (sub.description === undefined) {
      return undefined;
    }
    shape[key] = sub.description;
  }
  return { kind: "object", shape };
}

export function object<Sh extends Shape>(
  shape: Sh,
): StandardSchema<InferObject<Sh>, InferInputObject<Sh>> {
  const prototype: unknown = Object.getPrototypeOf(shape);
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError(
      "v.object shape must not set a custom prototype: declare the shape as a plain object literal",
    );
  }
  const entries = Object.entries(shape);
  const description = objectDescription(entries);
  return makeSchema<InferObject<Sh>, InferInputObject<Sh>>((value, path) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return failure(path, "not_an_object", { field: fieldName(path) });
    }
    const record = value as Record<string, unknown>,
      out: Record<string, unknown> = {};
    let issues: Issue[] | null = null;
    const childPath: PathSegment[] = [...path, ""];
    for (const [key, sub] of entries) {
      if (Object.hasOwn(record, key)) {
        childPath[path.length] = key;
        const result = sub.runAt(record[key], childPath);
        if (result.ok) {
          if (result.value !== undefined) {
            setOwn(out, key, result.value);
          }
        } else {
          issues = appendIssues(issues, result.issues);
        }
      } else if (sub.isOptional !== true) {
        const params = { field: key };
        const issue: Issue = {
          path: [...path, key],
          code: "required",
          message: validationMessage("required", params),
          params,
        };
        issues = appendIssues(issues, [issue]);
      }
      if (issues !== null && issues.length >= MAX_ISSUES) {
        break;
      }
    }
    return issues === null ? { ok: true, value: out as InferObject<Sh> } : { ok: false, issues };
  }, description);
}

export function union<Ss extends readonly Schema<unknown>[]>(
  schemas: readonly [...Ss],
): StandardSchema<SchemaInfer<Ss[number]>, SchemaInferInput<Ss[number]>> {
  const members = [...schemas];
  const options: SchemaDescription[] = [];
  let describable = true;
  for (const schema of members) {
    if (schema.description === undefined) {
      describable = false;
      break;
    }
    options.push(schema.description);
  }
  return makeSchema<SchemaInfer<Ss[number]>, SchemaInferInput<Ss[number]>>(
    (value, path) => {
      for (const schema of members) {
        const result = schema.runAt(value, path);
        if (result.ok) {
          return { ok: true, value: result.value as SchemaInfer<Ss[number]> };
        }
      }
      return failure(path, "no_union_match", { field: fieldName(path) });
    },
    describable ? { kind: "union", options } : undefined,
  );
}

function isFileValue(value: unknown): value is FileValue {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "name" in value &&
    typeof value.name === "string" &&
    "type" in value &&
    typeof value.type === "string" &&
    "size" in value &&
    typeof value.size === "number" &&
    "arrayBuffer" in value &&
    typeof value.arrayBuffer === "function" &&
    "text" in value &&
    typeof value.text === "function"
  );
}

export function file(options: FileOptions = {}): Schema<FileValue> {
  const { maxSize, types } = options;
  if (maxSize !== undefined && (!Number.isInteger(maxSize) || maxSize < 0)) {
    throw new TypeError("v.file maxSize must be a non-negative integer");
  }
  const allowedEssences =
    types === undefined ? undefined : new Set(types.map((type) => mediaEssence(type)));
  const declaredTypes = types === undefined ? undefined : [...types],
    declaredTypeList = types === undefined ? "" : types.join(", ");
  return makeSchema(
    (value, path) => {
      if (!isFileValue(value)) {
        return failure(path, "not_a_file", { field: fieldName(path) });
      }
      if (maxSize !== undefined && value.size > maxSize) {
        return failure(path, "file_too_large", { field: fieldName(path), maxSize });
      }
      if (allowedEssences !== undefined && !allowedEssences.has(mediaEssence(value.type))) {
        return failure(path, "invalid_file_type", {
          field: fieldName(path),
          types: declaredTypeList,
        });
      }
      return { ok: true, value };
    },
    {
      kind: "file",
      ...(maxSize === undefined ? {} : { maxSize }),
      ...(declaredTypes === undefined ? {} : { types: declaredTypes }),
    },
  );
}

export const v = {
  array,
  boolean,
  coerce,
  file,
  literal,
  null: nullSchema,
  number,
  object,
  optional,
  string,
  union,
};

export namespace v {
  export type Infer<S> = S extends Schema<infer T> ? T : never;
}
