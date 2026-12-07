/**
 * ファイルベースルーティングの核。
 *
 * 習った相手：Fresh と Sol（ファイルベースルーティング、型付き
 * パラメータ）と Astro（静的ルートが動的ルートに勝つ）。パターンは
 * ファイル名の綴りを使う：[name] がパラメータ、[...name] が rest
 * セグメント。
 */
export type RouteSegment =
  | { kind: "static"; value: string }
  | { kind: "param"; name: string }
  | { kind: "rest"; name: string };

export interface RouteMatch<T> {
  value: T;
  pattern: string;
  params: Record<string, string>;
}

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

export function parsePattern(pattern: string): RouteSegment[] {
  if (!pattern.startsWith("/")) {
    throw new Error(`route pattern must start with /: ${pattern}`);
  }
  const rawSegments = pattern.split("/").filter((s) => s.length > 0),
    segments: RouteSegment[] = [],
    seen = new Set<string>();
  for (const [index, raw] of rawSegments.entries()) {
    if (raw.startsWith("[...") && raw.endsWith("]")) {
      const name = raw.slice(4, -1);
      assertParamName(name, pattern);
      if (index !== rawSegments.length - 1) {
        throw new Error(`rest segment must be last: ${pattern}`);
      }
      assertFresh(seen, name, pattern);
      segments.push({ kind: "rest", name });
    } else if (raw.startsWith("[") && raw.endsWith("]")) {
      const name = raw.slice(1, -1);
      assertParamName(name, pattern);
      assertFresh(seen, name, pattern);
      segments.push({ kind: "param", name });
    } else if (raw.includes("[") || raw.includes("]")) {
      throw new Error(`malformed segment ${raw} in pattern: ${pattern}`);
    } else {
      segments.push({ kind: "static", value: raw });
    }
  }
  return segments;
}

function assertParamName(name: string, pattern: string): void {
  if (!PARAM_NAME.test(name)) {
    throw new Error(`invalid param name ${name} in pattern: ${pattern}`);
  }
}

function assertFresh(seen: Set<string>, name: string, pattern: string): void {
  if (seen.has(name)) {
    throw new Error(`duplicate param name ${name} in pattern: ${pattern}`);
  }
  seen.add(name);
}

function splitPathname(pathname: string): string[] {
  // 照合はデコード済みのセグメントで行う（バックエンドの照合と
  // 同じ規則）。静的セグメントはデコード後の文字列と比較し、
  // パラメータもデコード後の値を受け取る。
  // 3段（split → filter → map）では中間の配列が2つできるため、
  // 1回の走査で切り出しとデコードまで行う（結果は同じ。
  // バックエンドの splitPath と同じ最適化。第3回チューニング）。
  const out: string[] = [];
  let start = 0;
  for (let i = 0; i <= pathname.length; i += 1) {
    if (i === pathname.length || pathname[i] === "/") {
      if (i > start) {
        out.push(decode(pathname.slice(start, i)));
      }
      start = i + 1;
    }
  }
  return out;
}

/** 16進2桁を伴わない "%"：この形は decodeURIComponent が必ず例外にする。 */
const INVALID_ESCAPE = /%(?![0-9A-Fa-f]{2})/u;

function decode(part: string): string {
  // "%" を含まない部分はデコードしても変わらないため、呼び出しを省く。
  if (!part.includes("%")) {
    return part;
  }
  // 16進2桁を伴わない "%" がある時点でデコードは必ず失敗する。
  // 例外を起こしてから拾うのではなく、先に判定してそのまま返す
  // （結果は従来と同じ。バックエンドの decodeSegment と同じ規則・
  // 同じ最適化。第3回チューニング）。
  if (INVALID_ESCAPE.test(part)) {
    return part;
  }
  try {
    return decodeURIComponent(part);
  } catch {
    // 壊れた % エンコーディングは例外にせず、そのままの文字列
    // として扱う（バックエンドの decodeSegment と同じ規則）。
    return part;
  }
}

function matchSegments(segments: RouteSegment[], parts: string[]): Record<string, string> | null {
  // パラメータの受け皿は、最初のパラメータに出会うまで確保
  // しない。ルータの走査では不一致で終わるパターンが大半で
  // あり、パターンごとのオブジェクト確保が積み上がっていた。
  let params: Record<string, string> | null = null;
  let i = 0;
  for (const segment of segments) {
    if (segment.kind === "rest") {
      params ??= {};
      params[segment.name] = parts.slice(i).join("/");
      return params;
    }
    const part = parts[i];
    if (part === undefined) {
      return null;
    }
    if (segment.kind === "static") {
      if (part !== segment.value) {
        return null;
      }
    } else {
      params ??= {};
      params[segment.name] = part;
    }
    i += 1;
  }
  return i === parts.length ? (params ?? {}) : null;
}

export function matchPattern(pattern: string, pathname: string): Record<string, string> | null {
  return matchSegments(parsePattern(pattern), splitPathname(pathname));
}

export function createRouter<T>(routes: { pattern: string; value: T }[]): Router<T> {
  // パターンのパースはここで一度だけ行い、マッチのたびには行わない。
  // Bench/router.bench.ts の計測で、リクエストごとの再パースが
  // マッチ時間の大半を占めていた（変更前は45ルートで 24-30 µs）。
  const prepared = routes
    .map((route) => ({ ...route, segments: parsePattern(route.pattern) }))
    .toSorted((x, y) => comparePatterns(x.pattern, y.pattern));
  return {
    match(pathname: string): RouteMatch<T> | null {
      const parts = splitPathname(pathname);
      for (const route of prepared) {
        const params = matchSegments(route.segments, parts);
        if (params !== null) {
          return { params, pattern: route.pattern, value: route.value };
        }
      }
      return null;
    },
  };
}

/** 具体度ランク：静的 > パラメータ > rest。セグメントごとに比較する。 */
function segmentRank(segment: RouteSegment | undefined): number {
  if (segment === undefined) {
    return 1.5;
  }
  if (segment.kind === "static") {
    return 3;
  }
  if (segment.kind === "param") {
    return 2;
  }
  return 1;
}

export function comparePatterns(a: string, b: string): number {
  const sa = parsePattern(a);
  const sb = parsePattern(b);
  const len = Math.max(sa.length, sb.length);
  for (let i = 0; i < len; i += 1) {
    const diff = segmentRank(sb[i]) - segmentRank(sa[i]);
    if (diff !== 0) {
      return diff;
    }
  }
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

export function sortPatterns(patterns: string[]): string[] {
  return patterns.toSorted(comparePatterns);
}

export interface Router<T> {
  match(pathname: string): RouteMatch<T> | null;
}

/**
 * 2つのパターンが、同じ具体パスに一致しうるかどうか。静的セグメント
 * 同士は値が一致する場合だけ重なり、パラメータは任意の1セグメントと
 * 重なる。rest は残り全部（0個以上）と重なるため、rest に到達した
 * 時点で重なりが確定する。ページとエンドポイントの競合検出に使う。
 */
export function patternsOverlap(a: string, b: string): boolean {
  const sa = parsePattern(a),
    sb = parsePattern(b);
  let i = 0;
  for (;;) {
    const x = sa[i],
      y = sb[i];
    if (x === undefined && y === undefined) {
      return true;
    }
    if (x?.kind === "rest" || y?.kind === "rest") {
      return true;
    }
    if (x === undefined || y === undefined) {
      return false;
    }
    if (x.kind === "static" && y.kind === "static" && x.value !== y.value) {
      return false;
    }
    i += 1;
  }
}

/**
 * ページのパターンとエンドポイントの宣言パスの競合を落とす。ページが
 * 応答するのは GET／HEAD だけであるため、競合になるのは GET／HEAD の
 * エンドポイントだけである（他のメソッドはページと共存できる）。
 * 実行時の優先順位でごまかさず、ビルド時に明示的に止める。
 */
export function assertNoEndpointConflicts(
  pages: readonly string[],
  endpoints: readonly { method: string; path: string }[],
): void {
  for (const endpoint of endpoints) {
    if (endpoint.method === "GET" || endpoint.method === "HEAD") {
      for (const pattern of pages) {
        if (patternsOverlap(pattern, endpoint.path)) {
          throw new Error(
            `route conflict: page ${pattern} overlaps endpoint ${endpoint.method} ${endpoint.path}`,
          );
        }
      }
    }
  }
}

/**
 * ページパターンに適用される _layout のパターンを、外側から内側の
 * 順で返す。layout のパターンは、それが置かれたディレクトリの
 * パターンであり、セグメント境界で前方一致するものが適用される。
 * 404（パターン "/404"）にはルートの layout だけが適用される。
 */
function patternDepth(pattern: string): number {
  return pattern.split("/").filter((segment) => segment !== "").length;
}

export function layoutPatternsFor(layoutPatterns: string[], pattern: string): string[] {
  return layoutPatterns
    .filter(
      (layoutPattern) =>
        layoutPattern === "/" ||
        pattern === layoutPattern ||
        pattern.startsWith(`${layoutPattern}/`),
    )
    .toSorted((a, b) => patternDepth(a) - patternDepth(b));
}
