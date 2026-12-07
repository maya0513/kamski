/**
 * パスの照合の部品（dispatcher の内部）。宣言パス（セグメント列）と
 * 実際のパスを突き合わせ、パラメータを取り出す。壊れた %
 * エンコーディングはデコードせず、そのままの文字列として扱う。
 */
import type { Segment } from "./path.ts";

function decodeSegment(segment: string): string {
  // "%" を含まないセグメントは、デコードしても変わらない。
  // その場合は呼び出し自体を省く（大半のパスが該当する）。
  if (!segment.includes("%")) {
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
  return pathname
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => decodeSegment(segment));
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

/** クエリを検証用のオブジェクトにする。同じキーが複数あれば最初の一つ。 */
export function queryRecord(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of url.searchParams) {
    if (!Object.hasOwn(out, key)) {
      out[key] = value;
    }
  }
  return out;
}
