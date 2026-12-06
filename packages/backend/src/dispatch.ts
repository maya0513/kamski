/**
 * ディスパッチャ：fetch 形の核。
 *
 * 静的なディスパッチ表（ビルド時に宣言から生成されるデータ）を
 * 引いて、対象のエンドポイントについて一方向に流す：
 * アクセスの確認（fail-closed）→ requirement の解決 → 入力の検証
 * （関所）→ ハンドラ → 応答の検査。全体共通の処理層は挟まない。
 * 核は Node API を持たず、(Request) => Promise<Response> の形
 * だけが通貨である。
 *
 * 失敗時の応答の形は固定である：入力の検証に失敗したら 400 で
 * { error: "validation_failed", issues }、表と宣言のアクセスが
 * 食い違う・不明な場合は 403、例外は 500。検証を通らなかった
 * 入力はハンドラに一切渡らない（関所の契約）。
 */
import { isMultipartBody, json, type Endpoint, type RuntimeInputSpec } from "./endpoint.ts";
import type { Segment } from "./path.ts";
import type { Issue, Result, Schema } from "./validator.ts";

export type { Segment } from "./path.ts";

/**
 * ディスパッチ表の1行（データ）。auth は宣言から写した文字列で、
 * "public" | "required" のどちらでもない行は dispatcher が
 * fail-closed で拒否する。表がデータであることは、将来インフラ
 * 側のルーティング設定へ変換する余地を残すためでもある。
 */
export interface RouteEntry {
  method: string;
  path: string;
  segments: readonly Segment[];
  auth: string;
  endpoint: Endpoint;
}

/** 表の1行の材料（route() へ渡す形）。生成コードはこの形で表を組み立てる。 */
export interface RouteSpec {
  method: string;
  path: string;
  segments: readonly Segment[];
  auth: string;
  endpoint: Endpoint;
}

/** 生成されたディスパッチ表が使う組み立て関数。 */
export function route(spec: RouteSpec): RouteEntry {
  return {
    auth: spec.auth,
    endpoint: spec.endpoint,
    method: spec.method,
    path: spec.path,
    segments: spec.segments,
  };
}

/**
 * 表の索引：先頭セグメントで候補を絞るための内部構造。表の順序が
 * 優先順位である契約は変えず、候補の列は元の順序を保つ。索引は
 * 表（配列の同一性）ごとに一度だけ作って WeakMap に覚えるため、
 * 生成された表がモジュールに常駐する使い方では初回だけの費用に
 * なる。表は生成後に書き換わらない前提である（静的なデータ）。
 */
interface DispatchIndex {
  /** 先頭が静的セグメントの行：その値 → 候補列（先頭がパラメータの行と、元の順序で混ぜ済み）。 */
  byFirstSegment: Map<string, RouteEntry[]>;
  /** 先頭がパラメータの行だけの列。先頭の値が索引にない要求では、この列が候補になる。 */
  paramFirst: RouteEntry[];
  /** セグメントを持たない行（"/"）だけの列。 */
  root: RouteEntry[];
}

interface IndexedEntry {
  order: number;
  entry: RouteEntry;
}

const indexCache = new WeakMap<readonly RouteEntry[], DispatchIndex>();

function mergeByOrder(a: readonly IndexedEntry[], b: readonly IndexedEntry[]): RouteEntry[] {
  const merged: RouteEntry[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    // どちらも元の位置を持つため、添字の先には必ず値がある。
    const x = a[i] as IndexedEntry;
    const y = b[j] as IndexedEntry;
    if (x.order < y.order) {
      merged.push(x.entry);
      i += 1;
    } else {
      merged.push(y.entry);
      j += 1;
    }
  }
  for (; i < a.length; i += 1) {
    merged.push((a[i] as IndexedEntry).entry);
  }
  for (; j < b.length; j += 1) {
    merged.push((b[j] as IndexedEntry).entry);
  }
  return merged;
}

function buildIndex(routes: readonly RouteEntry[]): DispatchIndex {
  const staticFirst = new Map<string, IndexedEntry[]>(),
    paramFirst: IndexedEntry[] = [],
    root: RouteEntry[] = [];
  for (const [order, entry] of routes.entries()) {
    const [first] = entry.segments;
    if (first === undefined) {
      root.push(entry);
    } else if (first.kind === "static") {
      const list = staticFirst.get(first.value);
      if (list === undefined) {
        staticFirst.set(first.value, [{ entry, order }]);
      } else {
        list.push({ entry, order });
      }
    } else {
      paramFirst.push({ entry, order });
    }
  }
  const byFirstSegment = new Map<string, RouteEntry[]>();
  for (const [value, list] of staticFirst) {
    byFirstSegment.set(value, mergeByOrder(list, paramFirst));
  }
  return {
    byFirstSegment,
    paramFirst: paramFirst.map((indexed) => indexed.entry),
    root,
  };
}

function candidatesFor(
  routes: readonly RouteEntry[],
  path: readonly string[],
): readonly RouteEntry[] {
  let index = indexCache.get(routes);
  if (index === undefined) {
    index = buildIndex(routes);
    indexCache.set(routes, index);
  }
  if (path.length === 0) {
    return index.root;
  }
  // 長さが等しいことを確認済みではないが、path は空でないため先頭はある。
  return index.byFirstSegment.get(path[0] as string) ?? index.paramFirst;
}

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

function splitPath(pathname: string): string[] {
  return pathname
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => decodeSegment(segment));
}

function matchSegments(
  pattern: readonly Segment[],
  path: readonly string[],
): Record<string, string> | null {
  if (pattern.length !== path.length) {
    return null;
  }
  // パラメータの受け皿は、最初のパラメータに出会うまで確保
  // しない。表の走査では不一致で終わる行が大半であり、行ごとの
  // オブジェクト確保が積み上がっていた。
  let params: Record<string, string> | null = null;
  for (const [index, segment] of pattern.entries()) {
    // 長さが等しいことを確認済みなので、添字の先には必ず値がある。
    const actual = path[index] as string;
    if (segment.kind === "static") {
      if (segment.value !== actual) {
        return null;
      }
    } else {
      params ??= {};
      params[segment.name] = actual;
    }
  }
  return params ?? {};
}

/** クエリを検証用のオブジェクトにする。同じキーが複数あれば最初の一つ。 */
function queryRecord(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of url.searchParams) {
    if (!Object.hasOwn(out, key)) {
      out[key] = value;
    }
  }
  return out;
}

function parseJsonText(text: string): Result<unknown> {
  if (text.trim() === "") {
    return { ok: true, value: undefined };
  }
  try {
    // JSON.parse の結果は、ts-reset により unknown として得られる。
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return {
      ok: false,
      issues: [
        {
          path: ["body"],
          code: "invalid_json",
          message: "body は正しい JSON でなければなりません",
        },
      ],
    };
  }
}

const bodyEncoder = new TextEncoder();

/**
 * 本文のサイズ上限の事前判定。Content-Length が宣言されていて
 * 上限を超えるなら、本文を読まずに落とすための確認である。
 * 宣言がない（chunked 等）場合は、読み終わった実量で判定する。
 */
function contentLengthExceeds(request: Request, limit: number): boolean {
  const header = request.headers.get("content-length");
  if (header === null) {
    return false;
  }
  const length = Number(header);
  return Number.isFinite(length) && length > limit;
}

function payloadTooLarge(): Response {
  return json(413, { error: "payload_too_large" });
}

interface RawInput {
  params: Record<string, string>;
  query: Record<string, string>;
  request: Request;
}

async function runEndpoint(
  entry: RouteEntry,
  raw: RawInput,
  ctx: unknown,
  maxBodyBytes: number,
): Promise<Response> {
  try {
    return await runEndpointChecked(entry, raw, ctx, maxBodyBytes);
  } catch {
    // 解決やハンドラの例外は、すべてここで 500 に倒す（requirement の解決を含む）。
    return json(500, { error: "internal_error" });
  }
}

async function readBodyValue(
  spec: RuntimeInputSpec["body"],
  request: Request,
  issues: Issue[],
  maxBodyBytes: number,
): Promise<{ value?: unknown; response?: Response }> {
  if (spec === undefined) {
    return {};
  }
  // サイズ上限は本文を読む場所（検証の段）で効かせる。関所の
  // 順序（アクセス確認→requirement→検証）は変えない。
  if (contentLengthExceeds(request, maxBodyBytes)) {
    return { response: payloadTooLarge() };
  }
  if (isMultipartBody(spec)) {
    return readMultipartValue(spec.schema, request, issues, maxBodyBytes);
  }
  const text = await request.text();
  if (bodyEncoder.encode(text).length > maxBodyBytes) {
    return { response: payloadTooLarge() };
  }
  const parsed = parseJsonText(text);
  if (!parsed.ok) {
    return { response: json(400, { error: "validation_failed", issues: parsed.issues }) };
  }
  const result = spec.runAt(parsed.value, ["body"]);
  if (result.ok) {
    return { value: result.value };
  }
  issues.push(...result.issues);
  return {};
}

/**
 * Multipart の本文を読む。フォームデータの項目（文字列か File）を
 * レコードにし（同じ名前が複数あれば最初の一つ）、内側のスキーマ
 * で検証する。実量（文字列のバイト数とファイルのサイズの合計）が
 * 上限を超えたら 413 に倒す。
 */
async function readMultipartValue(
  schema: Schema<unknown>,
  request: Request,
  issues: Issue[],
  maxBodyBytes: number,
): Promise<{ value?: unknown; response?: Response }> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return {
      response: json(400, {
        error: "validation_failed",
        issues: [
          {
            path: ["body"],
            code: "invalid_form_data",
            message: "body は正しいフォームデータでなければなりません",
          },
        ],
      }),
    };
  }
  const record: Record<string, unknown> = {};
  let totalBytes = 0;
  for (const [name, value] of form.entries()) {
    totalBytes += typeof value === "string" ? bodyEncoder.encode(value).length : value.size;
    if (!Object.hasOwn(record, name)) {
      record[name] = value;
    }
  }
  if (totalBytes > maxBodyBytes) {
    return { response: payloadTooLarge() };
  }
  const result = schema.runAt(record, ["body"]);
  if (result.ok) {
    return { value: result.value };
  }
  issues.push(...result.issues);
  return {};
}

async function runEndpointChecked(
  entry: RouteEntry,
  raw: RawInput,
  ctx: unknown,
  maxBodyBytes: number,
): Promise<Response> {
  const { endpoint } = entry;
  // 表（データ）と宣言のアクセスが食い違う行は、どちらも信用せず拒否する。
  if (entry.auth !== endpoint.access.kind) {
    return json(403, { error: "forbidden" });
  }
  const resolved: unknown[] = [];
  if (endpoint.access.kind === "required") {
    for (const req of endpoint.access.requires) {
      const result = await req.resolve(raw.request, ctx);
      if (!result.ok) {
        return result.response;
      }
      resolved.push(result.value);
    }
  }
  const spec = endpoint.input,
    issues: Issue[] = [];
  let paramsValue: unknown = {},
    queryValue: unknown = {};
  if (spec.params !== undefined) {
    const result = spec.params.runAt(raw.params, ["params"]);
    if (result.ok) {
      paramsValue = result.value;
    } else {
      issues.push(...result.issues);
    }
  }
  if (spec.query !== undefined) {
    const result = spec.query.runAt(raw.query, ["query"]);
    if (result.ok) {
      queryValue = result.value;
    } else {
      issues.push(...result.issues);
    }
  }
  const bodyOutcome = await readBodyValue(spec.body, raw.request, issues, maxBodyBytes);
  if (bodyOutcome.response !== undefined) {
    return bodyOutcome.response;
  }
  if (issues.length > 0) {
    return json(400, { error: "validation_failed", issues });
  }
  const value = await endpoint.handler(
    { body: bodyOutcome.value, params: paramsValue, query: queryValue },
    ctx,
    resolved,
  );
  if (value instanceof Response) {
    // 業務エラー等のためにハンドラが直接返した Response はそのまま通す。
    return value;
  }
  const checked = endpoint.output.run(value);
  if (!checked.ok) {
    // 応答の形が宣言と違うのはサーバ側の欠陥であり、中身は外に出さない。
    return json(500, { error: "response_validation_failed" });
  }
  return json(200, checked.value);
}

/**
 * ディスパッチ表と ctx から、一致したエンドポイントだけを実行する
 * ハンドラを作る。どの宣言パスにも一致しなければ null を返す
 * （404 に倒さない）ため、統合ハンドラ（本体 kamski のランタイム）
 * が「次へ渡す」判断に使える。ただし、宣言パスには一致したが
 * メソッドが違う場合は、API の 404 として { error: "not_found" } の
 * JSON を返す（405 ではなく 404、というバックエンドの決めに
 * 従う。ページ側へ渡すと HTML の 404 になってしまうため）。
 * ctx は不透明であり、そのまま requirement とハンドラへ渡す。表の
 * 順序が優先順位であり、静的な区切りを先に置くのはビルド時の生成
 * （build.ts の並び替え）の仕事である。
 */
/** Dispatcher の調整値。省略した項目は既定値になる。 */
export interface DispatchOptions {
  /** 本文のサイズ上限（バイト）。既定は DEFAULT_MAX_BODY_BYTES。 */
  maxBodyBytes?: number;
}

/** 本文のサイズ上限の既定値（1 MB）。 */
export const DEFAULT_MAX_BODY_BYTES = 1_000_000;

export async function dispatchRequest(
  routes: readonly RouteEntry[],
  ctx: unknown,
  request: Request,
  options?: DispatchOptions,
): Promise<Response | null> {
  const maxBodyBytes = options?.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
    url = new URL(request.url),
    path = splitPath(url.pathname);
  let pathMatched = false;
  for (const entry of candidatesFor(routes, path)) {
    const params = matchSegments(entry.segments, path);
    if (params !== null) {
      if (entry.method === request.method) {
        const response = await runEndpoint(
          entry,
          { params, query: queryRecord(url), request },
          ctx,
          maxBodyBytes,
        );
        return response;
      }
      pathMatched = true;
    }
  }
  return pathMatched ? json(404, { error: "not_found" }) : null;
}

/**
 * ディスパッチ表と ctx から fetch 形ハンドラを作る。一致しない要求は
 * 404 { error: "not_found" } に倒す（単体で使う場合の契約）。
 */
export function createDispatcher(
  routes: readonly RouteEntry[],
  ctx: unknown,
  options?: DispatchOptions,
): (request: Request) => Promise<Response> {
  return async (request: Request): Promise<Response> => {
    const response = await dispatchRequest(routes, ctx, request, options);
    return response ?? json(404, { error: "not_found" });
  };
}
