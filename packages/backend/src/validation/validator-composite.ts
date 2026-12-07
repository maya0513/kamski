/**
 * 検証ライブラリの合成部品（optional / array / object / union / file）と、
 * 部品全体を束ねる `v` 名前空間の組み立て。
 *
 * 土台とプリミティブは validator.ts にあり、こちらはそれにだけ
 * 依存する（一方向にして循環を避ける）。object の検証結果は、
 * 宣言したキーだけを持つ新しいオブジェクトである（宣言にない
 * キーは落とす）。入力でも応答でも同じで、「応答スキーマにない
 * フィールドは外に出ない」という性質はこの落下に支えられている。
 */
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
  type Issue,
  type OptionalSchema,
  type PathSegment,
  type Result,
  type Schema,
  type FileOptions,
  type FileValue,
  type SchemaDescription,
} from "./validator.ts";

export function optional<S extends Schema<unknown>>(schema: S): OptionalSchema<SchemaInfer<S>> {
  const base = makeSchema<SchemaInfer<S> | undefined>(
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

export function array<S extends Schema<unknown>>(item: S): Schema<SchemaInfer<S>[]> {
  return makeSchema(
    (value, path) => {
      if (!Array.isArray(value)) {
        return failure(path, "not_an_array", `${fieldName(path)} は配列でなければなりません`);
      }
      const out: SchemaInfer<S>[] = [];
      const issues: Issue[] = [];
      // 子の path は使い回す：push して子を呼び、戻ったら pop する。
      // Issue 側は failure() が path を複製して持つため、同期的に進む
      // 検証ではこの使い回しが見えることはない。
      const childPath: PathSegment[] = [...path, 0];
      for (let index = 0; index < value.length; index += 1) {
        childPath[path.length] = index;
        const result = item.runAt(value[index], childPath) as Result<SchemaInfer<S>>;
        if (result.ok) {
          out.push(result.value);
        } else {
          issues.push(...result.issues);
        }
      }
      return issues.length > 0 ? { ok: false, issues } : { ok: true, value: out };
    },
    item.description === undefined ? undefined : { item: item.description, kind: "array" },
  );
}

/** オブジェクトの形の宣言（キーからスキーマへの対応）。 */
export type Shape = Record<string, Schema<unknown>>;

/**
 * オブジェクトの宣言から検証後の型を導く。optional なキーは型でも
 * `key?: T` になり、必須キーはそのまま残る。
 */
export type InferObject<Sh extends Shape> = {
  [K in keyof Sh as Sh[K] extends OptionalSchema<unknown> ? K : never]?: Exclude<
    SchemaInfer<Sh[K]>,
    undefined
  >;
} & {
  [K in keyof Sh as Sh[K] extends OptionalSchema<unknown> ? never : K]: SchemaInfer<Sh[K]>;
};

/**
 * Object の内省情報を組み立てる。子の全員が持っている場合だけ
 * object 全体も持つ（欠けた子があれば持たない。変換側が黙って
 * 落とさずエラーにするため）。
 */
function objectDescription(
  entries: readonly [string, Schema<unknown>][],
): SchemaDescription | undefined {
  const shape: Record<string, SchemaDescription> = {};
  for (const [key, sub] of entries) {
    if (sub.description === undefined) {
      return undefined;
    }
    shape[key] = sub.description;
  }
  return { kind: "object", shape };
}

export function object<Sh extends Shape>(shape: Sh): Schema<InferObject<Sh>> {
  // 宣言の走査は生成時に一度だけ行い、検証のたびに Object.entries
  // を作り直さない。
  const entries = Object.entries(shape);
  const description = objectDescription(entries);
  return makeSchema((value, path) => {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return failure(
        path,
        "not_an_object",
        `${fieldName(path)} はオブジェクトでなければなりません`,
      );
    }
    // 形が object であることを確認済みの値を、キーで引ける形として読む。
    const record = value as Record<string, unknown>,
      out: Record<string, unknown> = {},
      issues: Issue[] = [];
    // 子の path は array と同じく使い回す（末尾の要素だけ差し替える）。
    const childPath: PathSegment[] = [...path, ""];
    for (const [key, sub] of entries) {
      if (Object.hasOwn(record, key)) {
        childPath[path.length] = key;
        const result = sub.runAt(record[key], childPath);
        if (result.ok) {
          // 結果が undefined なら「値がない」ことと同義なので、キー自体を残さない。
          if (result.value !== undefined) {
            out[key] = result.value;
          }
        } else {
          issues.push(...result.issues);
        }
      } else if (sub.isOptional !== true) {
        issues.push({ path: [...path, key], code: "required", message: `${key} は必須です` });
      }
    }
    return issues.length > 0 ? { ok: false, issues } : { ok: true, value: out as InferObject<Sh> };
  }, description);
}

export function union<Ss extends readonly Schema<unknown>[]>(
  schemas: readonly [...Ss],
): Schema<SchemaInfer<Ss[number]>> {
  const options: SchemaDescription[] = [];
  let describable = true;
  for (const schema of schemas) {
    if (schema.description === undefined) {
      describable = false;
      break;
    }
    options.push(schema.description);
  }
  return makeSchema(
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

/**
 * 検証ライブラリの表口。部品は全部ここから使う。
 * `v.null` は nullSchema の別名（null は識別子にできないため、
 * オブジェクトのプロパティとしてだけこの名前を持つ）。
 */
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

/**
 * MIME タイプの本質部分（パラメータを除いたもの）を返す。ランタイム
 * によっては File の type にパラメータが付く（例：Bun はテキストに
 * "text/plain;charset=utf-8" を返す）ため、種別の比較は本質部分で
 * 行い、ランタイム差で受理・拒否が変わらないようにする。
 */
function mimeEssence(type: string): string {
  const semicolon = type.indexOf(";");
  const essence = semicolon === -1 ? type : type.slice(0, semicolon);
  return essence.trim().toLowerCase();
}

export function file(options: FileOptions = {}): Schema<FileValue> {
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
  /** 宣言から検証後の型を取り出す（v.Infer<typeof schema>）。 */
  export type Infer<S> = S extends Schema<infer T> ? T : never;
}
