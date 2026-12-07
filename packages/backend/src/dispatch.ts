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
import { readBodyValue } from "./body.ts";
import { json, type Endpoint } from "./endpoint.ts";
import {
  hasHookCallbacks,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  type DispatchHooks,
  type RequestSnapshot,
} from "./hooks.ts";
import { arrayQueryKeys, matchSegments, queryRecord, splitPath } from "./match.ts";
import type { Segment } from "./path.ts";
import type { Issue } from "./validator.ts";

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
      if (first.kind === "rest") {
        // Rest だけのパス（"/[...all]"）は残り0個として空のパス
        // （"/"）にも一致するため、root の候補にも入れる。
        root.push(entry);
      }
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

interface RawInput {
  params: Record<string, string>;
  query: Record<string, string | string[]>;
  request: Request;
}

/** クエリの宣言がないエンドポイントに渡す空のレコード（検証段では読まれない）。 */
const EMPTY_QUERY: Record<string, string | string[]> = {};

/** 1件の実行に必要な不透明な文脈と調整値。引数の数を増やさずに渡す。 */
interface EndpointRun {
  ctx: unknown;
  maxBodyBytes: number;
  hooks: DispatchHooks | undefined;
  snapshot: RequestSnapshot | null;
}

async function runEndpoint(entry: RouteEntry, raw: RawInput, run: EndpointRun): Promise<Response> {
  try {
    return await runEndpointChecked(entry, raw, run);
  } catch (error) {
    // 解決やハンドラの例外は、すべてここで 500 に倒す（requirement の解決を含む）。
    if (run.hooks !== undefined && run.snapshot !== null) {
      notifyError(run.hooks, run.snapshot, error);
    }
    return json(500, { error: "internal_error" });
  }
}

async function runEndpointChecked(
  entry: RouteEntry,
  raw: RawInput,
  run: EndpointRun,
): Promise<Response> {
  const { endpoint } = entry;
  // 表（データ）と宣言のアクセスが食い違う行は、どちらも信用せず拒否する。
  if (entry.auth !== endpoint.access.kind) {
    return json(403, { error: "forbidden" });
  }
  // アクセスが required なのに requires が空の宣言は、定義時検査をすり抜けた
  // 偽造であり、何も要求しないまま通すことはしない（fail-closed）。
  if (endpoint.access.kind === "required" && endpoint.access.requires.length === 0) {
    return json(403, { error: "forbidden" });
  }
  const resolved: unknown[] = [];
  if (endpoint.access.kind === "required") {
    for (const req of endpoint.access.requires) {
      const result = await req.resolve(raw.request, run.ctx);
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
  const bodyOutcome = await readBodyValue(spec.body, raw.request, run.maxBodyBytes);
  if (bodyOutcome.response !== undefined) {
    return bodyOutcome.response;
  }
  issues.push(...bodyOutcome.issues);
  if (issues.length > 0) {
    return json(400, { error: "validation_failed", issues });
  }
  const value = await endpoint.handler(
    { body: bodyOutcome.value, params: paramsValue, query: queryValue },
    run.ctx,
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
  /** 観測フック。dispatcher が実際に処理した要求についてだけ呼ばれる。 */
  hooks?: DispatchHooks;
}

/** 1件の振り分けの実行条件。ctx は必須で、調整値は任意である。 */
export interface DispatchRequestOptions extends DispatchOptions {
  ctx: unknown;
}

/** 本文のサイズ上限の既定値（1 MB）。 */
export const DEFAULT_MAX_BODY_BYTES = 1_000_000;

export async function dispatchRequest(
  routes: readonly RouteEntry[],
  request: Request,
  options: DispatchRequestOptions,
): Promise<Response | null> {
  const { hooks } = options,
    maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES,
    url = new URL(request.url),
    path = splitPath(url.pathname),
    // コールバックのないフックではスナップショットを作らない（通知先がない）。
    snapshot = hooks === undefined || !hasHookCallbacks(hooks) ? null : requestSnapshot(request);
  let pathMatched = false;
  for (const entry of candidatesFor(routes, path)) {
    const params = matchSegments(entry.segments, path);
    if (params !== null) {
      if (entry.method === request.method) {
        if (hooks !== undefined && snapshot !== null) {
          notifyRequest(hooks, snapshot);
        }
        const response = await runEndpoint(
          entry,
          {
            params,
            // クエリのレコード化は、query の宣言があるエンドポイントだけが使う。
            // 宣言がなければ走査自体を省く（値は検証段でしか読まれない）。
            query:
              entry.endpoint.input.query === undefined
                ? EMPTY_QUERY
                : queryRecord(url, arrayQueryKeys(entry.endpoint.input.query)),
            request,
          },
          {
            ctx: options.ctx,
            hooks,
            maxBodyBytes,
            snapshot,
          },
        );
        if (hooks !== undefined && snapshot !== null) {
          notifyResponse(hooks, snapshot, response);
        }
        return response;
      }
      pathMatched = true;
    }
  }
  if (!pathMatched) {
    return null;
  }
  const response = json(404, { error: "not_found" });
  if (hooks !== undefined && snapshot !== null) {
    notifyRequest(hooks, snapshot);
    notifyResponse(hooks, snapshot, response);
  }
  return response;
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
    const response = await dispatchRequest(routes, request, { ...options, ctx });
    if (response !== null) {
      return response;
    }
    // 一致しなかった要求の 404 は、このハンドラ自身が処理したことに
    // なるため、観測フックもここで一巡させる。
    const fallback = json(404, { error: "not_found" }),
      dispatchHooks = options?.hooks;
    if (dispatchHooks !== undefined && hasHookCallbacks(dispatchHooks)) {
      const snapshot = requestSnapshot(request);
      notifyRequest(dispatchHooks, snapshot);
      notifyResponse(dispatchHooks, snapshot, fallback);
    }
    return fallback;
  };
}
