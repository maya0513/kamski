/**
 * 検証ライブラリ（関所）の核：部品の土台とプリミティブ。
 *
 * 外から来るデータは、最初は全部「型の分からないただの値」である。
 * スキーマは値の形の宣言であり、宣言から「実行時の検査」と
 * 「TypeScript の型」の両方が出る。検査は例外を投げず、成功なら
 * 検証済みの値、失敗なら間違いの場所（path）・種類（code）・
 * 説明（message）を持つ Issue の列を返す。
 *
 * 設計の出所は docs の検証ライブラリ草案（v0）。部品は意図的に
 * 小さく絞ってあり、合成部品（optional / array / object / union）と
 * `v` 名前空間の組み立ては validator-composite.ts に置く（この
 * ファイルは土台とプリミティブだけを持ち、循環を避ける）。
 */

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
 * スキーマ：形の宣言。`_output` は型だけの幻のプロパティで、
 * 宣言から検証後の型を導く（Infer）ためにある。実行時には存在しない。
 */
export interface Schema<T> {
  readonly _output?: T;
  /** オブジェクトの中で「なくてもよいキー」かどうか。optional だけが true。 */
  readonly isOptional?: boolean;
  /** 値を検証する（path は空から始める公開入口）。 */
  run(value: unknown): Result<T>;
  /** パスを引き継いで検証する内部入口。合成部品が子を呼ぶために使う。 */
  runAt(value: unknown, path: readonly PathSegment[]): Result<T>;
}

/** 省略可能を表すスキーマ。optional で包んだ印で、object の中でキーの省略を許す。 */
export interface OptionalSchema<T> extends Schema<T | undefined> {
  readonly isOptional: true;
}

/** 宣言から検証後の型を取り出す。型を2回書かないための道具。 */
export type Infer<S> = S extends Schema<infer T> ? T : never;

type Check<T> = (value: unknown, path: readonly PathSegment[]) => Result<T>;

/** 検査関数からスキーマを組み立てる。合成部品もこの土台を使う。 */
export function makeSchema<T>(check: Check<T>): Schema<T> {
  return {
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
  return makeSchema((value, path) => {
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
  });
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

export function number(options: NumberOptions = {}): Schema<number> {
  return makeSchema((value, path) => {
    // NaN は typeof が "number" だが、値としては数値の形をしていない。
    if (typeof value !== "number" || Number.isNaN(value)) {
      return failure(path, "not_a_number", `${fieldName(path)} は数値でなければなりません`);
    }
    return checkNumber(value, options, path);
  });
}

export function boolean(): Schema<boolean> {
  return makeSchema((value, path) => {
    if (typeof value !== "boolean") {
      return failure(path, "not_a_boolean", `${fieldName(path)} は真偽値でなければなりません`);
    }
    return { ok: true, value };
  });
}

export function nullSchema(): Schema<null> {
  return makeSchema((value, path) => {
    if (value !== null) {
      return failure(path, "not_null", `${fieldName(path)} は null でなければなりません`);
    }
    return { ok: true, value };
  });
}

export function literal<V extends string | number | boolean>(expected: V): Schema<V> {
  return makeSchema((value, path) => {
    if (value !== expected) {
      return failure(
        path,
        "not_a_literal",
        `${fieldName(path)} は ${JSON.stringify(expected)} でなければなりません`,
      );
    }
    return { ok: true, value: expected };
  });
}

/**
 * クエリ専用の読み替え。クエリの値は常に文字列であり、v.number は
 * "2" を数値として受け付けない（厳密にやる）。文字列から数値への
 * 読み替えはこの包みの中だけに閉じ込め、規則を散らばらせない。
 */
export const coerce: {
  number(options?: NumberOptions): Schema<number>;
} = {
  number: (options: NumberOptions = {}): Schema<number> =>
    makeSchema((value, path) => {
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
    }),
};
