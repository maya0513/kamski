import {
  boolean,
  coerce,
  failure,
  fieldName,
  literal,
  makeSchema,
  nullSchema,
  number,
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

const MAX_ISSUES = 100;

function appendIssues(issues: Issue[] | null, next: readonly Issue[]): Issue[] {
  const merged = issues === null ? [...next] : [...issues, ...next];
  return merged.length > MAX_ISSUES ? merged.slice(0, MAX_ISSUES) : merged;
}

export function array<S extends Schema<unknown>>(
  item: S,
): StandardSchema<SchemaInfer<S>[], SchemaInferInput<S>[]> {
  return makeSchema<SchemaInfer<S>[], SchemaInferInput<S>[]>(
    (value, path) => {
      if (!Array.isArray(value)) {
        return failure(path, "not_an_array", `${fieldName(path)} は配列でなければなりません`);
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
    item.description === undefined ? undefined : { item: item.description, kind: "array" },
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
    throw new TypeError("object schema shape must not set a custom prototype");
  }
  const entries = Object.entries(shape);
  const description = objectDescription(entries);
  return makeSchema<InferObject<Sh>, InferInputObject<Sh>>((value, path) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return failure(
        path,
        "not_an_object",
        `${fieldName(path)} はオブジェクトでなければなりません`,
      );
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
            Object.defineProperty(out, key, {
              configurable: true,
              enumerable: true,
              value: result.value,
              writable: true,
            });
          }
        } else {
          issues = appendIssues(issues, result.issues);
        }
      } else if (sub.isOptional !== true) {
        const issue: Issue = {
          path: [...path, key],
          code: "required",
          message: `${key} は必須です`,
        };
        issues = appendIssues(issues, [issue]);
      }
    }
    return issues === null ? { ok: true, value: out as InferObject<Sh> } : { ok: false, issues };
  }, description);
}

export function union<Ss extends readonly Schema<unknown>[]>(
  schemas: readonly [...Ss],
): StandardSchema<SchemaInfer<Ss[number]>, SchemaInferInput<Ss[number]>> {
  const options: SchemaDescription[] = [];
  let describable = true;
  for (const schema of schemas) {
    if (schema.description === undefined) {
      describable = false;
      break;
    }
    options.push(schema.description);
  }
  return makeSchema<SchemaInfer<Ss[number]>, SchemaInferInput<Ss[number]>>(
    (value, path) => {
      for (const schema of schemas) {
        const result = schema.runAt(value, path);
        if (result.ok) {
          return { ok: true, value: result.value as SchemaInfer<Ss[number]> };
        }
      }
      return failure(path, "no_union_match", `${fieldName(path)} はいずれの形式にも一致しません`);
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

function mimeEssence(type: string): string {
  const semicolon = type.indexOf(";");
  const essence = semicolon === -1 ? type : type.slice(0, semicolon);
  return essence.trim().toLowerCase();
}

export function file(options: FileOptions = {}): Schema<FileValue> {
  if (
    options.maxSize !== undefined &&
    (!Number.isInteger(options.maxSize) || options.maxSize < 0)
  ) {
    throw new TypeError("maxSize must be a non-negative integer");
  }
  return makeSchema(
    (value, path) => {
      if (!isFileValue(value)) {
        return failure(path, "not_a_file", `${fieldName(path)} はファイルでなければなりません`);
      }
      if (options.maxSize !== undefined && value.size > options.maxSize) {
        return failure(
          path,
          "file_too_large",
          `${fieldName(path)} は ${options.maxSize} バイト以下でなければなりません`,
        );
      }
      if (
        options.types !== undefined &&
        !options.types.some((allowed) => mimeEssence(allowed) === mimeEssence(value.type))
      ) {
        return failure(
          path,
          "invalid_file_type",
          `${fieldName(path)} は許可された種別のファイルでなければなりません`,
        );
      }
      return { ok: true, value };
    },
    {
      kind: "file",
      ...(options.maxSize === undefined ? {} : { maxSize: options.maxSize }),
      ...(options.types === undefined ? {} : { types: options.types }),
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
