/**
 * ストリーミング SSR と非同期境界（AsyncBoundary）。
 *
 * 習った相手：Sol（ServerNode::async_：非同期は明示的な境界の
 * 中にだけ置き、ページの残りは同期で描く）。ページコンポーネント
 * 自体は従来通り同期の純粋関数のままであり、非同期のデータ取得と
 * 描画は境界のタスク関数の中だけで行う。
 *
 * 描画は2つの形がある。解決済み描画（renderPageResolved）は全ての
 * 境界を解決してから最終 HTML を返す（静的ビルドと CSR ナビゲーション
 * 用）。ストリーミング描画（renderPageStream）は、まず外側と境界の
 * フォールバックを含む HTML を流し、境界が解決するたびに差し替え
 * チャンクを続けて流す（out-of-order streaming）。境界内の例外は
 * ページ全体の 500 にはならず、境界のエラー表示に倒れる。
 */
import { Fragment, createContext, h, type ComponentChildren, type VNode } from "preact";
import { useContext } from "preact/hooks";
import { renderToString } from "preact-render-to-string";
import {
  IslandContext,
  createIslandCollector,
  type IslandCollector,
  type IslandInfo,
  type IslandInstance,
} from "./island.ts";
import { ImageContext, type ImageManifest } from "./image.ts";
import type { RenderedPage } from "./render.ts";
import type { RuntimeStreamResult } from "./runtime.ts";

/** 境界の入れ子の深さの上限（自己再帰するタスクへの歯止め）。 */
const MAX_GENERATION = 100;

/** 境界内の例外時に出す内容。値、または例外を受け取る関数。 */
export type AsyncErrorFallback = ComponentChildren | ((error: unknown) => ComponentChildren);

/** 境界の中身を非同期に作るタスク関数の形。 */
export type AsyncBoundaryTask = () => Promise<ComponentChildren>;

export interface AsyncBoundaryProps {
  /** 解決するまでの間に出す内容。省略時は空。 */
  fallback?: ComponentChildren;
  /**
   * 境界内の例外時に出す内容。値をそのまま出すか、例外を受け取る
   * 関数にする。省略時は例外メッセージを含む既定の表示になる。
   */
  errorFallback?: AsyncErrorFallback;
  /**
   * 境界の中身を非同期に作るタスク。コンポーネントの children
   * ではなく関数で受けるのは、評価をフレームワーク側の描画に
   * 委ねるためである（ページの同期描画では呼ばれない）。
   */
  children: AsyncBoundaryTask;
}

/** 境界タスクの結果。例外は値として捕らえるため、この promise は reject しない。 */
export type BoundaryOutcome =
  | { kind: "resolved"; content: ComponentChildren }
  | { kind: "error"; error: unknown };

export interface BoundaryRecord {
  id: number;
  /** 登録時点の入れ子の深さ。初期描画が 0 で、中身の描画ごとに増える。 */
  generation: number;
  errorFallback: AsyncErrorFallback | undefined;
  outcome: Promise<BoundaryOutcome>;
}

export interface AsyncCollector {
  records: BoundaryRecord[];
  /** 中身の描画中だけ進む入れ子の深さ。境界の登録が読む。 */
  generation: number;
  register(
    task: () => Promise<ComponentChildren>,
    errorFallback: AsyncErrorFallback | undefined,
  ): BoundaryRecord;
}

async function runBoundaryTask(task: () => Promise<ComponentChildren>): Promise<BoundaryOutcome> {
  try {
    return { content: await task(), kind: "resolved" };
  } catch (error) {
    return { error, kind: "error" };
  }
}

export function createAsyncCollector(): AsyncCollector {
  const records: BoundaryRecord[] = [];
  const collector: AsyncCollector = {
    generation: 0,
    records,
    register(task, errorFallback) {
      const { generation } = collector,
        outcome: Promise<BoundaryOutcome> =
          generation > MAX_GENERATION
            ? Promise.resolve({
                error: new Error(`async boundary nesting exceeded ${MAX_GENERATION} levels`),
                kind: "error",
              })
            : runBoundaryTask(task),
        record: BoundaryRecord = { errorFallback, generation, id: records.length, outcome };
      records.push(record);
      return record;
    },
  };
  return collector;
}

const AsyncContext = createContext<AsyncCollector | null>(null);

/**
 * 非同期境界。サーバ描画の文脈（解決済み／ストリーミングのどちらか）
 * の中ではタスクを登録し、フォールバックと目印を描く。文脈の外
 * （クライアント描画など）ではフォールバックだけを描く。
 */
export function AsyncBoundary(props: AsyncBoundaryProps): VNode {
  const collector = useContext(AsyncContext);
  if (typeof props.children !== "function") {
    throw new TypeError(
      "AsyncBoundary children must be a function returning a promise (the async task)",
    );
  }
  if (collector === null) {
    return h(Fragment, null, props.fallback);
  }
  const record = collector.register(props.children, props.errorFallback);
  return h(
    Fragment,
    null,
    h("span", { "data-kamski-async-start": String(record.id), hidden: true }),
    props.fallback,
    h("span", { "data-kamski-async-end": String(record.id), hidden: true }),
  );
}

/**
 * 境界の差し替えを行うブラウザ側の関数。ストリーミングの最初の
 * チャンクにスクリプトとして載せるため、自己完結でなければなら
 * ない（モジュール内の他の値や関数を参照しない）。目印が見つから
 * ない場合（差し替え済みの文書など）は静かに諦める。
 */
export function asyncSwap(id: number): void {
  const src = document.querySelector(`#kamski-async-src-${id}`),
    start = document.querySelector(`[data-kamski-async-start="${id}"]`);
  if (src === null || start === null) {
    src?.remove();
    return;
  }
  const isEnd = (node: ChildNode | null): boolean =>
    node instanceof HTMLElement && node.dataset.kamskiAsyncEnd === String(id);
  let node: ChildNode | null = start.nextSibling;
  while (node !== null && !isEnd(node)) {
    const next: ChildNode | null = node.nextSibling;
    node.remove();
    node = next;
  }
  // 終了目印があればその手前へ、無ければ開始目印の直後から順に差し込む。
  let anchor: ChildNode = start,
    child: ChildNode | null = src.firstChild;
  while (child !== null) {
    if (node === null) {
      anchor.after(child);
      anchor = child;
    } else {
      node.before(child);
    }
    child = src.firstChild;
  }
  start.remove();
  node?.remove();
  src.remove();
}

/** AsyncSwap をブラウザに渡すスクリプト（最初のチャンクに一度だけ載せる）。 */
export const ASYNC_SWAP_SCRIPT = `<script>globalThis.__kamskiAsync=${asyncSwap.toString()};</script>`;

export interface StreamRenderOptions {
  /** Island の同一性解決表（islands/ のファイルからビルドが作る）。 */
  islandInfo?: ReadonlyMap<object, IslandInfo>;
  /** 画像マニフェスト（ビルドが .kamski/images.ts に固定する）。 */
  imageManifest?: ImageManifest;
}

interface RenderSession {
  islands: IslandCollector;
  async: AsyncCollector;
  images: ImageManifest;
}

function createSession(options?: StreamRenderOptions): RenderSession {
  const info = options?.islandInfo;
  return {
    async: createAsyncCollector(),
    images: options?.imageManifest ?? {},
    islands: createIslandCollector((definition) => info?.get(definition)),
  };
}

function renderOnce<P>(node: VNode<P>, session: RenderSession): string {
  const wrapped = h(
    IslandContext.Provider,
    { value: session.islands },
    h(
      AsyncContext.Provider,
      { value: session.async },
      h(ImageContext.Provider, { value: session.images }, node),
    ),
  );
  return renderToString(wrapped);
}

/**
 * ErrorFallback が関数形かどうか。ComponentChildren との union では
 * typeof の絞り込みが Function を残してしまうため、型述語で切り分ける。
 */
function isErrorFallbackFn(
  value: AsyncErrorFallback,
): value is (error: unknown) => ComponentChildren {
  return typeof value === "function";
}

/** 境界1件分の中身（解決した内容、またはエラー表示）を描く。 */
function renderBoundaryContent(
  record: BoundaryRecord,
  outcome: BoundaryOutcome,
  session: RenderSession,
): string {
  const previous = session.async.generation;
  session.async.generation = record.generation + 1;
  try {
    if (outcome.kind === "error") {
      const { errorFallback } = record;
      if (isErrorFallbackFn(errorFallback)) {
        return renderOnce(h(Fragment, null, errorFallback(outcome.error)), session);
      }
      if (errorFallback !== undefined) {
        return renderOnce(h(Fragment, null, errorFallback), session);
      }
      const message =
        outcome.error instanceof Error ? outcome.error.message : String(outcome.error);
      return renderOnce(
        h("div", { "data-kamski-async-error": String(record.id) }, message),
        session,
      );
    }
    return renderOnce(h(Fragment, null, outcome.content), session);
  } finally {
    session.async.generation = previous;
  }
}

/**
 * 境界の目印区間（開始 span から終了 span まで）を中身で置き換える。
 * 目印が既に消えている場合（外側の境界のフォールバック内にあり、
 * 外側の置き換えで一緒に消えた場合）は何もしない。
 */
function substituteBoundary(html: string, record: BoundaryRecord, contentHtml: string): string {
  const startAttr = `data-kamski-async-start="${record.id}"`,
    startAttrIndex = html.indexOf(startAttr);
  if (startAttrIndex === -1) {
    return html;
  }
  const endAttrIndex = html.indexOf(`data-kamski-async-end="${record.id}"`, startAttrIndex),
    spanStart = html.lastIndexOf("<", startAttrIndex),
    spanEnd = html.indexOf(">", endAttrIndex) + 1;
  return html.slice(0, spanStart) + contentHtml + html.slice(spanEnd);
}

async function resolveRemaining(
  html: string,
  session: RenderSession,
  outcomes: Map<number, BoundaryOutcome>,
): Promise<string> {
  const pending = session.async.records.filter((record) => !outcomes.has(record.id));
  if (pending.length === 0) {
    return html;
  }
  const settled = await Promise.all(
    pending.map(async (record) => ({ outcome: await record.outcome, record })),
  );
  let next = html;
  for (const { outcome, record } of settled) {
    outcomes.set(record.id, outcome);
  }
  // 外側の境界から置き換える。外側のフォールバック内にあった
  // 境界は、外側の置き換えで目印ごと消えるため、中身は破棄される
  // （substituteBoundary が目印なしを検めて何もしない）。
  for (const { outcome, record } of settled) {
    next = substituteBoundary(next, record, renderBoundaryContent(record, outcome, session));
  }
  return resolveRemaining(next, session, outcomes);
}

/**
 * 解決済み描画：全ての境界を解決した最終 HTML を返す。
 * 静的ビルドと、CSR ナビゲーション（差し替え用スクリプトを
 * 実行できないため完了した HTML が要る）に使う。
 */
export async function renderPageResolved<P>(
  node: VNode<P>,
  options?: StreamRenderOptions,
): Promise<RenderedPage> {
  const session = createSession(options),
    html = await resolveRemaining(renderOnce(node, session), session, new Map());
  return { bodyHtml: html, islands: session.islands.instances };
}

function patchChunk(id: number, contentHtml: string): string {
  return `<div hidden id="kamski-async-src-${id}">${contentHtml}</div><script>globalThis.__kamskiAsync(${id})</script>`;
}

const PENDING: unique symbol = Symbol("kamski.asyncPending");

/** 解決済みの境界が残っていれば、宣言順に差し替えチャンクを流す。 */
async function* drainSettled(
  session: RenderSession,
  queue: BoundaryRecord[],
  done: Map<number, BoundaryOutcome>,
): AsyncGenerator<string, void, undefined> {
  const [record, ...rest] = queue;
  if (record === undefined) {
    return;
  }
  if (!done.has(record.id)) {
    const probed = await Promise.race([record.outcome, Promise.resolve(PENDING)]);
    if (probed !== PENDING) {
      done.set(record.id, probed);
      yield patchChunk(record.id, renderBoundaryContent(record, probed, session));
    }
  }
  yield* drainSettled(session, rest, done);
}

async function* streamRemaining(
  session: RenderSession,
  done: Map<number, BoundaryOutcome>,
): AsyncGenerator<string, void, undefined> {
  const pending = session.async.records.filter((record) => !done.has(record.id));
  if (pending.length === 0) {
    return;
  }
  const first = await Promise.race(
    pending.map(async (record) => ({ outcome: await record.outcome, record })),
  );
  done.set(first.record.id, first.outcome);
  yield patchChunk(first.record.id, renderBoundaryContent(first.record, first.outcome, session));
  yield* drainSettled(session, pending, done);
  yield* streamRemaining(session, done);
}

/**
 * ストリーミング描画：最初のチャンクは外側とフォールバックを含む
 * HTML（境界がある場合は差し替え関数のスクリプトを先頭に付ける）。
 * 以後は境界が解決するたびに差し替えチャンクを流す。解決順は
 * 宣言順ではなく完了順であり、入れ子の境界は親の後に続く。
 * 戻り値はページ全体の island 一覧。
 */
export async function* renderPageStream<P>(
  node: VNode<P>,
  options?: StreamRenderOptions,
): AsyncGenerator<string, IslandInstance[], undefined> {
  const session = createSession(options),
    html = renderOnce(node, session);
  yield session.async.records.length > 0 ? ASYNC_SWAP_SCRIPT + html : html;
  yield* streamRemaining(session, new Map());
  return session.islands.instances;
}

async function drainChunks(
  body: AsyncGenerator<string, IslandInstance[], undefined>,
  chunks: string[],
): Promise<IslandInstance[]> {
  const step = await body.next();
  if (step.done === true) {
    return step.value;
  }
  chunks.push(step.value);
  return drainChunks(body, chunks);
}

/**
 * ストリーム結果を全て読み切り、通常の描画結果に畳む。
 * Dev サーバ（逐次表示より正しさを優先する）が使う。
 */
export async function collectStreamResult(result: RuntimeStreamResult): Promise<{
  title: string;
  meta: RuntimeStreamResult["meta"];
  page: RenderedPage;
}> {
  const chunks: string[] = [],
    islands = await drainChunks(result.body, chunks);
  return {
    meta: result.meta,
    page: { bodyHtml: chunks.join(""), islands },
    title: result.title,
  };
}
