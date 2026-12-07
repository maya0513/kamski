/**
 * ランタイムの核：環境に依存しない fetch ハンドラ。Request を受けて
 * Response を返す純粋な層で、Node の API（http／fs／path）は使わない。
 * 描画は SSG／dev と同じ生成エントリ（renderRuntimeRoute）を使い、
 * 静的ファイルの解決はアダプタが注入する resolveStatic に委ねる。
 * 環境依存（listen、静的ファイル、バインディング）はアダプタ側の
 * 責務であり、この核に Cloudflare Workers 向けアダプタを足すときも
 * ここは触らない（celld は Workers 互換のため、そのまま動く）。
 *
 * 配信の規則（統合ハンドラ）：
 * - まずバックエンドのディスパッチ表に一致する要求をエンドポイント
 *   へ渡す。一致しなければ次へ進む（生成エントリの executeBackend が
 *   null を返す）。エンドポイントに _middleware は適用されない。
 * - GET／HEAD では次に静的成果物（dist）を探し、あれば再描画しない。
 * - ランタイムが描くのは prerender = false のページだけであり、
 *   リクエストごとに load → 描画を行う。
 * - streaming = true のページは境界の解決を待たずに流し始める
 *   （ページキャッシュは通らない。CSR ナビゲーションの要求には
 *   生成エントリが解決済み HTML を返す）。
 * - _middleware（ルートのみ）は動的なページ処理にだけ適用される。
 *   静的成果物は middleware を通らない。
 * リクエストをまたぐ状態はモジュールスコープに持たない（isolate が
 * 退役する環境でも壊れないため）。
 */
import { navigationSpread } from "../build/build-helpers.ts";
import type { KamskiConfig } from "../config.ts";
import {
  hasHookCallbacks,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  type DispatchHooks,
} from "@kamski-js/backend";
import type { PageMeta } from "./manifest.ts";
import type { Middleware } from "./runtime-api.ts";
import {
  type DocumentOptions,
  type RenderedPage,
  documentParts,
  renderDocument,
} from "../render/render.ts";
import type { IslandInstance } from "../render/island.ts";
import type { Router } from "./router.ts";

export interface RuntimeRendered {
  title: string;
  meta: PageMeta | undefined;
  page: RenderedPage;
}

/**
 * ストリーミング描画の結果。本文はチャンクの非同期列であり、
 * 列の完了時の戻り値がページ全体の island 一覧になる。
 */
export interface RuntimeStreamResult {
  title: string;
  meta: PageMeta | undefined;
  body: AsyncGenerator<string, IslandInstance[], undefined>;
}

/** 生成エントリの描画関数の戻り値。load の結果値（redirect / notFound）を含む。 */
export type RuntimeRenderResult =
  | RuntimeRendered
  | { stream: RuntimeStreamResult }
  | { skipped: true }
  | { redirect: { url: string; status: number } }
  | { notfound: true };

/** 生成エントリがランタイム向けに公開する関数の形。 */
export interface RuntimeEntry {
  renderRuntimeRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    request: Request,
    config: KamskiConfig,
  ): Promise<RuntimeRenderResult>;
  renderRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    config: KamskiConfig,
  ): Promise<RuntimeRenderResult>;
  /** バックエンドのディスパッチ。一致しなければ null（次へ渡す）。 */
  executeBackend(request: Request): Promise<Response | null>;
  middleware: Middleware | null;
  /**
   * Workers アダプタが env（bindings）を渡す窓口。生成エントリは
   * 最初の呼び出しだけを受け付け、createCtx の引数として届ける。
   * Node アダプタは呼ばない（createCtx の引数は undefined）。
   */
  bindEnv?(env: unknown): void;
  /** サーバ設定ファイルが export した観測フック。無ければ null。 */
  hooks?: DispatchHooks | null;
}

export interface RuntimeApp {
  config: KamskiConfig;
  pages: Router<string>;
  hasNotfound: boolean;
  /** _500 ページがあるか。例外時にカスタム 500 を描くために使う。 */
  hasError: boolean;
  entry: RuntimeEntry;
  /** 観測フック。エンドポイントが処理した要求は dispatcher 側が通知するため、ここでは扱わない。 */
  hooks?: DispatchHooks | null;
}

/**
 * 静的成果物の解決はアダプタの責務。なければ null を返す。
 * 要求も一緒に渡す：Workers のように候補 URL を要求の URL から
 * 組むアダプタでも、リゾルバ（とハンドラ）をリクエストごとに
 * 作り直さずに済むようにするためである（第3回チューニング：
 * ハンドラの毎回構築は、クロージャごとのフィードバックが
 * 冷えたままになる費用が実測された）。
 */
export type StaticResolver = (pathname: string, request: Request) => Promise<Response | null>;

function textResponse(status: number, body: string): Response {
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8" },
    status,
  });
}

function documentResponse(app: RuntimeApp, status: number, rendered: RuntimeRendered): Response {
  const html = renderDocument({
    lang: app.config.lang,
    loaderSrc: "/assets/client.js",
    page: rendered.page,
    title: rendered.title,
    ...(rendered.meta === undefined ? {} : { meta: rendered.meta }),
    // CSR ナビゲーションが有効で island のないページには、横取り
    // 専用のスクリプトタグが要る（island のあるページは loader が担う）。
    ...navigationSpread({
      islandCount: rendered.page.islands.length,
      loaderSrc: "/assets/client.js",
      navigation: app.config.clientNavigation === true,
    }),
  });
  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8" },
    status,
  });
}

function redirectResponse(result: { url: string; status: number }): Response {
  return new Response(null, {
    headers: { location: result.url },
    status: result.status,
  });
}

/**
 * ストリーミング応答。最初のチャンクを引いてから Response を作る
 * ため、境界の外の即時失敗は通常の 500 に倒れる（SSE と同じ規則）。
 * ドキュメントの tail（island ペイロードと loader）は、island の
 * 全体が確定する最後に流す。
 */
async function streamDocumentResponse(
  app: RuntimeApp,
  result: RuntimeStreamResult,
): Promise<Response> {
  const { body } = result,
    first = await body.next();
  const encoder = new TextEncoder(),
    documentOptions = (islands: IslandInstance[]): DocumentOptions => ({
      lang: app.config.lang,
      loaderSrc: "/assets/client.js",
      page: { bodyHtml: "", islands },
      title: result.title,
      ...(result.meta === undefined ? {} : { meta: result.meta }),
      // CSR ナビゲーションが有効で island のないページには、横取り
      // 専用のスクリプトタグが要る（documentResponse と同じ規則）。
      ...navigationSpread({
        islandCount: islands.length,
        loaderSrc: "/assets/client.js",
        navigation: app.config.clientNavigation === true,
      }),
    }),
    { head } = documentParts(documentOptions([]));
  let headSent = false,
    firstPending: string | null = null,
    finished = false,
    finalIslands: IslandInstance[] = [];
  if (first.done === true) {
    finished = true;
    finalIslands = first.value;
  } else {
    firstPending = first.value;
  }
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller): Promise<void> {
      if (!headSent) {
        headSent = true;
        controller.enqueue(encoder.encode(head));
        return;
      }
      if (firstPending !== null) {
        const chunk = firstPending;
        firstPending = null;
        controller.enqueue(encoder.encode(chunk));
        return;
      }
      if (finished) {
        controller.close();
        return;
      }
      const next = await body.next();
      if (next.done === true) {
        finished = true;
        finalIslands = next.value;
        const { tail } = documentParts(documentOptions(finalIslands));
        controller.enqueue(encoder.encode(tail));
        return;
      }
      controller.enqueue(encoder.encode(next.value));
    },
    async cancel(): Promise<void> {
      await body.return([]);
    },
  });
  return new Response(stream, {
    headers: { "content-type": "text/html; charset=utf-8" },
    status: 200,
  });
}

async function notFoundResponse(app: RuntimeApp): Promise<Response> {
  if (!app.hasNotfound) {
    return textResponse(404, "not found");
  }
  const rendered = await app.entry.renderRoute("/404", "/404", {}, app.config);
  if (!("page" in rendered)) {
    return textResponse(404, "not found");
  }
  return documentResponse(app, 404, rendered);
}

/**
 * 例外時の応答。_500 ページがあればそれを描き、無ければ（あるいは
 * _500 自体の描画が失敗したら）テキストの 500 に倒す。本文には
 * 例外の中身を出さない（バックエンドの固定形と同じ方針であり、
 * 中身は観測フックの onError で追える）。dev では開発支援として
 * 例外を表示する（dev-http の sendError）。
 */
async function errorResponse(app: RuntimeApp): Promise<Response> {
  if (app.hasError) {
    try {
      const rendered = await app.entry.renderRoute("/500", "/500", {}, app.config);
      if ("page" in rendered) {
        return documentResponse(app, 500, rendered);
      }
    } catch {
      // _500 の描画失敗はテキスト応答に倒す。
    }
  }
  return textResponse(500, "internal error");
}

export function createRuntimeHandler(
  app: RuntimeApp,
  resolveStatic: StaticResolver,
): (request: Request) => Promise<Response> {
  const dispatch = async (request: Request, pathname: string): Promise<Response> => {
    const pageMatch = app.pages.match(pathname);
    if (pageMatch !== null) {
      const rendered = await app.entry.renderRuntimeRoute(
        pageMatch.pattern,
        pathname,
        pageMatch.params,
        request,
        app.config,
      );
      if ("stream" in rendered) {
        return streamDocumentResponse(app, rendered.stream);
      }
      if ("page" in rendered) {
        return documentResponse(app, 200, rendered);
      }
      if ("redirect" in rendered) {
        return redirectResponse(rendered.redirect);
      }
      return notFoundResponse(app);
    }
    return notFoundResponse(app);
  };
  return async (request: Request): Promise<Response> => {
    const hooks = app.hooks ?? null,
      // コールバックのないフックではスナップショットを作らない（通知先がない）。
      snapshot = hooks === null || !hasHookCallbacks(hooks) ? null : requestSnapshot(request);
    try {
      const url = new URL(request.url);
      let { pathname } = url;
      if (pathname.length > 1 && pathname.endsWith("/")) {
        pathname = pathname.slice(0, -1);
      }
      const backendResponse = await app.entry.executeBackend(request);
      if (backendResponse !== null) {
        // エンドポイントが処理した要求の観測は dispatcher 側の担当。
        return backendResponse;
      }
      if (hooks !== null && snapshot !== null) {
        notifyRequest(hooks, snapshot);
      }
      let response: Response | null = null;
      if (request.method === "GET" || request.method === "HEAD") {
        response = await resolveStatic(pathname, request);
      }
      if (response === null) {
        const run = async (): Promise<Response> => {
          const answered = await dispatch(request, pathname);
          return answered;
        };
        const { middleware } = app.entry;
        if (middleware === null) {
          response = await run();
        } else {
          const answered: unknown = await middleware(request, run);
          if (!(answered instanceof Response)) {
            throw new TypeError("middleware must return a Response");
          }
          response = answered;
        }
      }
      if (hooks !== null && snapshot !== null) {
        notifyResponse(hooks, snapshot, response);
      }
      return response;
    } catch (error) {
      if (hooks !== null && snapshot !== null) {
        notifyError(hooks, snapshot, error);
      }
      return errorResponse(app);
    }
  };
}
