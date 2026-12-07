/**
 * パスの照合の部品（dispatcher の内部）。宣言パス（セグメント列）と
 * 実際のパスを突き合わせ、パラメータを取り出す。壊れた %
 * エンコーディングはデコードせず、そのままの文字列として扱う。
 */
import type { Segment } from "./path.ts";
import type { Schema } from "../validation/validator.ts";

/** 16進2桁を伴わない "%"：この形は decodeURIComponent が必ず例外にする。 */
const INVALID_ESCAPE = /%(?![0-9A-Fa-f]{2})/u;

function decodeSegment(segment: string): string {
  // "%" を含まないセグメントは、デコードしても変わらない。
  // その場合は呼び出し自体を省く（大半のパスが該当する）。
  if (!segment.includes("%")) {
    return segment;
  }
  // 16進2桁を伴わない "%" がある時点でデコードは必ず失敗する。
  // 例外を起こしてから拾うのではなく、先に判定してそのまま返す
  // （結果は従来と同じ。壊れた URL を送る相手が例外のコストを
  // こちらに負わせる形になっていた。第3回チューニング）。
  if (INVALID_ESCAPE.test(segment)) {
    return segment;
  }
  try {
    return decodeURIComponent(segment);
  } catch {
    // 壊れた % エンコーディングは、そのままの文字列として扱う。
    return segment;
  }
}

/** パス名をデコード済みセグメント列にする。 */
export function splitPath(pathname: string): string[] {
  // 3段（split → filter → map）では中間の配列が2つできるため、
  // 1回の走査で切り出しとデコードまで行う（結果は同じ。
  // 第3回チューニングで同一プロセス比較 −15〜37%）。
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i <= pathname.length; i += 1) {
    if (i === pathname.length || pathname[i] === "/") {
      if (i > start) {
        out.push(decodeSegment(pathname.slice(start, i)));
      }
      start = i + 1;
    }
  }
  return out;
}

/** 宣言パスと実際のパスを突き合わせる。一致しなければ null、一致すればパラメータ。 */
export function matchSegments(
  pattern: readonly Segment[],
  path: readonly string[],
): Record<string, string> | null {
  // パラメータの受け皿は、最初のパラメータに出会うまで確保
  // しない。表の走査では不一致で終わる行が大半であり、行ごとの
  // オブジェクト確保が積み上がっていた。
  let params: Record<string, string> | null = null;
  let i = 0;
  for (const segment of pattern) {
    if (segment.kind === "rest") {
      // Rest は残り全部（0個以上）を "/" でつないだ1つの値になる
      // （本体 router と同じ規則）。
      params ??= {};
      params[segment.name] = path.slice(i).join("/");
      return params;
    }
    const actual = path[i];
    if (actual === undefined) {
      return null;
    }
    if (segment.kind === "static") {
      if (segment.value !== actual) {
        return null;
      }
    } else {
      params ??= {};
      params[segment.name] = actual;
    }
    i += 1;
  }
  return i === path.length ? (params ?? {}) : null;
}

const NO_ARRAY_KEYS: ReadonlySet<string> = new Set();

/**
 * 結果のメモ（arrayQueryKeys 用）。スキーマは宣言時に作られる
 * 不変の値であり、同じスキーマへの問い合わせ結果は変わらない
 * ため、スキーマの同一性ごとに一度だけ内省する（dispatch の
 * たびに形を走査し直す費用をなくす。第3回チューニング）。
 */
const arrayKeysCache = new WeakMap<Schema<unknown>, ReadonlySet<string>>();

/**
 * クエリのスキーマで配列として宣言されたキーの集合（optional で
 * 包んだ配列も含む）。内省情報を持たないスキーマ（手書き等）では
 * 空になり、その場合は全キーが「最初の値」の規則に倒れる。
 */
export function arrayQueryKeys(schema: Schema<unknown>): ReadonlySet<string> {
  const cached = arrayKeysCache.get(schema);
  if (cached !== undefined) {
    return cached;
  }
  const keys = computeArrayQueryKeys(schema);
  arrayKeysCache.set(schema, keys);
  return keys;
}

function computeArrayQueryKeys(schema: Schema<unknown>): ReadonlySet<string> {
  const { description } = schema;
  if (description?.kind !== "object") {
    return NO_ARRAY_KEYS;
  }
  const keys = new Set<string>();
  for (const [key, field] of Object.entries(description.shape)) {
    const inner = field.kind === "optional" ? field.inner : field;
    if (inner.kind === "array") {
      keys.add(key);
    }
  }
  return keys.size === 0 ? NO_ARRAY_KEYS : keys;
}

/**
 * クエリを検証用のオブジェクトにする。配列として宣言されたキー
 * だけは繰り返しの全値を集め（1つだけでも配列にする）、それ
 * 以外のキーは同じキーが複数あれば最初の一つ（従来の規則）。
 */
export function queryRecord(
  url: URL,
  arrayKeys: ReadonlySet<string> = NO_ARRAY_KEYS,
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [key, value] of url.searchParams) {
    if (arrayKeys.has(key)) {
      const existing = out[key];
      if (Array.isArray(existing)) {
        existing.push(value);
      } else {
        out[key] = [value];
      }
    } else if (!Object.hasOwn(out, key)) {
      out[key] = value;
    }
  }
  return out;
}
