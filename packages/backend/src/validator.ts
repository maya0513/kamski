/**
 * 検証ライブラリ（関所）の核：部品の土台とプリミティブ。
 *
 * 外から来るデータは、最初は全部「型の分からないただの値」である。
 * スキーマは値の形の宣言であり、宣言から「実行時の検査」と
 * 「TypeScript の型」の両方が出る。検査は例外を投げず、成功なら
 * 検証済みの値、失敗なら間違いの場所（path）・種類（code）・
 * 説明（message）を持つ Issue の列を返す。
 *
 * 実装は自前だが、スキーマは Standard Schema（v1）規格に準拠する：
 * 各スキーマが `~standard`（version 1、vendor "kamski"、validate）
 * を持ち、他の検証ライブラリと相互運用できる形にしてある。
 * `~standard.validate` は出所 prefix を付けない素の検証であり、
 * 内部の Issue（code と prefix 付き path を持つ形）は dispatcher の
 * 400 応答用に別に維持する（ユーザーの決定：乗り換えはせず、
 * 自前実装のまま規格にだけ合わせる）。
 *
 * 設計の出所は docs の検証ライブラリ草案（v0）。部品は意図的に
 * 小さく絞ってあり、合成部品と `v` 名前空間の組み立ては
 * validator-composite.ts に置く（循環を避ける）。
 */

import type { SchemaDescription } from "./schema-description.ts";

export type { SchemaDescription } from "./schema-description.ts";

/** Issue の path の要素。オブジェクトのキーは文字列、配列の添字は数値。 */
export type PathSegment = string | number;

/** 検証の失敗1件。path は失敗した場所、code は機械可読な種類。 */
export interface Issue {
  path: PathSegment[];
  code: string;
  message: string;
}

/** 検証の結果。例外は投げず、この値で返す。 */
export type Result<T> = { ok: true; value: T } | { ok: false; issues: Issue[] };

/**
 * Standard Schema（v1）の issue の形。内部の Issue から code を
 * 落とし、path はキー列（文字列キーと配列の添字）として写す。
 * ルート自体の失敗（path が空）では path を付けない。
 */
export interface StandardIssue {
  readonly message: string;
  readonly path?: readonly PathSegment[];
}

/** Standard Schema（v1）の validate の結果。成功は { value }、失敗は { issues }。 */
export type StandardResult<T> =
  | { readonly value: T }
  | { readonly issues: readonly StandardIssue[] };

/**
 * Standard Schema（v1）の `~standard` プロパティの形。types は
 * 型だけの情報であり、実行時のオブジェクトには現れない（規格通り
 * 省略可能）。input と output が違うのは coerce.number だけであり、
 * それ以外は input = output = T である。
 */
export interface StandardSchemaProps<Input, Output> {
  readonly version: 1;
  readonly vendor: "kamski";
  readonly types?: { readonly input: Input; readonly output: Output };
  validate(value: unknown): StandardResult<Output>;
}

/**
 * スキーマ：形の宣言。`_output` は型だけの幻のプロパティで、
 * 宣言から検証後の型を導く（Infer）ためにある。実行時には存在しない。
 * `~standard` は Standard Schema 準拠の顔であり、実行時にも存在する。
 */
export interface Schema<T> {
  readonly _output?: T;
  readonly "~standard": StandardSchemaProps<T, T>;
  /** オブジェクトの中で「なくてもよいキー」かどうか。optional だけが true。 */
  readonly isOptional?: boolean;
  /** 内省情報（OpenAPI 生成用）。手書きスキーマ等では欠けることがある。 */
  readonly description?: SchemaDescription;
  /** 値を検証する（path は空から始める公開入口）。 */
  run(value: unknown): Result<T>;
  /** パスを引き継いで検証する内部入口。合成部品が子を呼ぶために使う。 */
  runAt(value: unknown, path: readonly PathSegment[]): Result<T>;
}

/**
 * 入力と出力の型が違うスキーマ（coerce.number 用）。Schema<T> の
 * 顔に加えて、`~standard.types` の input が入力側の型になる。
 * Infer は Schema 側から従来通り output を取り出す。`_input` は
 * 型だけの幻であり、入力側の型を1点から推論するためにある
 * （`~standard` の交差型から推すと推論が never に潰れるため）。
 */
export type StandardSchema<T, I> = Schema<T> & {
  readonly _input?: I;
  readonly "~standard": StandardSchemaProps<I, T>;
};

/** 省略可能を表すスキーマ。optional で包んだ印で、object の中でキーの省略を許す。 */
export interface OptionalSchema<T> extends Schema<T | undefined> {
  readonly isOptional: true;
}

/** 宣言から検証後の型を取り出す。型を2回書かないための道具。 */
export type Infer<S> = S extends Schema<infer T> ? T : never;

type Check<T> = (value: unknown, path: readonly PathSegment[]) => Result<T>;

/** 内部の Issue を Standard Schema の形に写す（code は落とす）。 */
function toStandardIssue(issue: Issue): StandardIssue {
  return issue.path.length === 0
    ? { message: issue.message }
    : { message: issue.message, path: [...issue.path] };
}

/**
 * 検査関数からスキーマを組み立てる。合成部品もこの土台を使う。
 * Standard Schema の validate はここで一度だけ用意し、素の検証
 * （path は空から、prefix なし）として振る舞う。I は入力側の型で、
 * 通常は T と同じであり、違うのは coerce.number（I = string）だけ
 * である。types は型だけの情報なので、実行時の validate の中身は
 * I によらず同じである。
 */
export function makeSchema<T, I = T>(
  check: Check<T>,
  description?: SchemaDescription,
): StandardSchema<T, I> {
  return {
    "~standard": {
      validate: (value: unknown): StandardResult<T> => {
        const result = check(value, []);
        return result.ok ? { value: result.value } : { issues: result.issues.map(toStandardIssue) };
      },
      vendor: "kamski",
      version: 1,
    },
    ...(description === undefined ? {} : { description }),
    run: (value: unknown): Result<T> => check(value, []),
    runAt: check,
  };
}

/** 失敗1件だけの Result。合成部品と dispatcher が共用する。 */
export function failure(
  path: readonly PathSegment[],
  code: string,
  message: string,
): Result<never> {
  return { ok: false, issues: [{ path: [...path], code, message }] };
}

/** メッセージに差し込む「値の名前」。path の末尾、なければ「値」。 */
export function fieldName(path: readonly PathSegment[]): string {
  const last = path.at(-1);
  return last === undefined ? "値" : String(last);
}

export interface StringOptions {
  minLength?: number;
  maxLength?: number;
  pattern?: RegExp;
}

export function string(options: StringOptions = {}): Schema<string> {
  return makeSchema(
    (value, path) => {
      if (typeof value !== "string") {
        return failure(path, "not_a_string", `${fieldName(path)} は文字列でなければなりません`);
      }
      if (options.minLength !== undefined && value.length < options.minLength) {
        return failure(
          path,
          "too_short",
          `${fieldName(path)} は ${options.minLength} 文字以上でなければなりません`,
        );
      }
      if (options.maxLength !== undefined && value.length > options.maxLength) {
        return failure(
          path,
          "too_long",
          `${fieldName(path)} は ${options.maxLength} 文字以下でなければなりません`,
        );
      }
      // パターンは lastIndex の状態を持つため、0 に戻してから使い、元の位置へ戻す。
      const { pattern } = options;
      if (pattern !== undefined) {
        const savedLastIndex = pattern.lastIndex;
        pattern.lastIndex = 0;
        const matches = pattern.test(value);
        pattern.lastIndex = savedLastIndex;
        if (!matches) {
          return failure(path, "pattern_mismatch", `${fieldName(path)} は形式が正しくありません`);
        }
      }
      return { ok: true, value };
    },
    {
      kind: "string",
      ...(options.minLength === undefined ? {} : { minLength: options.minLength }),
      ...(options.maxLength === undefined ? {} : { maxLength: options.maxLength }),
      ...(options.pattern === undefined ? {} : { pattern: options.pattern.source }),
    },
  );
}

export interface NumberOptions {
  int?: boolean;
  min?: number;
  max?: number;
}

/** 数値の制約検査。number と coerce.number が共用する（規則を1か所に）。 */
function checkNumber(
  value: number,
  options: NumberOptions,
  path: readonly PathSegment[],
): Result<number> {
  if (options.int === true && !Number.isInteger(value)) {
    return failure(path, "not_an_integer", `${fieldName(path)} は整数でなければなりません`);
  }
  if (options.min !== undefined && value < options.min) {
    return failure(
      path,
      "too_small",
      `${fieldName(path)} は ${options.min} 以上でなければなりません`,
    );
  }
  if (options.max !== undefined && value > options.max) {
    return failure(
      path,
      "too_big",
      `${fieldName(path)} は ${options.max} 以下でなければなりません`,
    );
  }
  return { ok: true, value };
}

/** 数値系の内省情報（number と coerce.number が共用する）。 */
function numberDescription(
  kind: "number" | "coerce-number",
  options: NumberOptions,
): SchemaDescription {
  return {
    kind,
    ...(options.int === undefined ? {} : { int: options.int }),
    ...(options.min === undefined ? {} : { min: options.min }),
    ...(options.max === undefined ? {} : { max: options.max }),
  };
}

export function number(options: NumberOptions = {}): Schema<number> {
  return makeSchema(
    (value, path) => {
      // NaN は typeof が "number" だが、値としては数値の形をしていない。
      if (typeof value !== "number" || Number.isNaN(value)) {
        return failure(path, "not_a_number", `${fieldName(path)} は数値でなければなりません`);
      }
      return checkNumber(value, options, path);
    },
    numberDescription("number", options),
  );
}

export function boolean(): Schema<boolean> {
  return makeSchema(
    (value, path) => {
      if (typeof value !== "boolean") {
        return failure(path, "not_a_boolean", `${fieldName(path)} は真偽値でなければなりません`);
      }
      return { ok: true, value };
    },
    { kind: "boolean" },
  );
}

export function nullSchema(): Schema<null> {
  return makeSchema(
    (value, path) => {
      if (value !== null) {
        return failure(path, "not_null", `${fieldName(path)} は null でなければなりません`);
      }
      return { ok: true, value };
    },
    { kind: "null" },
  );
}

export function literal<V extends string | number | boolean>(expected: V): Schema<V> {
  return makeSchema(
    (value, path) => {
      if (value !== expected) {
        return failure(
          path,
          "not_a_literal",
          `${fieldName(path)} は ${JSON.stringify(expected)} でなければなりません`,
        );
      }
      return { ok: true, value: expected };
    },
    { kind: "literal", value: expected },
  );
}

/**
 * ファイルの値（multipart の部品）。標準の File が持つ顔のうち、
 * ハンドラが要る部分だけを切り取った構造であり、dispatcher が
 * フォームデータから得た File がそのままこの形を満たす（ブラウザ
 * 側の File も同じ形であるため、型付きクライアントの入力にもなる）。
 */
export interface FileValue {
  readonly name: string;
  readonly type: string;
  readonly size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

export interface FileOptions {
  /** サイズの上限（バイト）。超過は検証の失敗として扱う。 */
  maxSize?: number;
  /** 許可する種別（MIME タイプ）の列。 */
  types?: readonly string[];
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
      if (options.types !== undefined && !options.types.includes(value.type)) {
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

/**
 * クエリ専用の読み替え。クエリの値は常に文字列であり、v.number は
 * "2" を数値として受け付けない（厳密にやる）。文字列から数値への
 * 読み替えはこの包みの中だけに閉じ込め、規則を散らばらせない。
 * 入力（文字列）と出力（数値）の型が違うため、Standard Schema の
 * types では input が string になる（このライブラリで唯一の例）。
 */
export const coerce: {
  number(options?: NumberOptions): StandardSchema<number, string>;
} = {
  number: (options: NumberOptions = {}): StandardSchema<number, string> =>
    makeSchema<number, string>(
      (value, path) => {
        if (typeof value !== "string") {
          return failure(path, "not_a_string", `${fieldName(path)} は文字列でなければなりません`);
        }
        const trimmed = value.trim();
        if (trimmed === "") {
          return failure(path, "not_a_number", `${fieldName(path)} は数値でなければなりません`);
        }
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed)) {
          return failure(path, "not_a_number", `${fieldName(path)} は数値でなければなりません`);
        }
        return checkNumber(parsed, options, path);
      },
      numberDescription("coerce-number", options),
    ),
};
