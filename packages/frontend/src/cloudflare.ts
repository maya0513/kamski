/**
 * Cloudflare Workers アダプタ：ランタイムの核（runtime.ts の fetch
 * ハンドラ）を Workers の fetch 契約に載せる薄い層。Node アダプタ
 * （server.ts）と対の形であり、違うのは入口と静的解決だけである。
 * 静的成果物は Workers Assets のバインディング（env.ASSETS）から
 * 引き、候補の順序は Node 版と同じ [rel, rel.html, rel/index.html]
 * （"/" は index.html のみ）。実行経路に Node の API は使わない
 * （celld の Node 互換は Partial であり、Workers の形に合わせる
 * ことがそのまま celld 互換の条件になる）。
 *
 * 統合ハンドラの全体（エンドポイントのディスパッチ、load、ページ
 * 描画）がそのまま Workers でも動く。env（bindings）の届け先は
 * サーバ設定ファイルの createCtx だけであり、アダプタは fetch の
 * たびに生成エントリの bindEnv へ env を渡す（受け付けは最初の
 * 1回だけ）。ページ・load・island・middleware へ env は渡らない
 * （バインディングを利用側コードへ公開しない、という決定は不変）。
 * createCtx の結果は isolate 内のモジュールに保持されるため、
 * セッション保存やページキャッシュのようなメモリ上の状態は
 * isolate を跨がない（isolate が退役すれば消える）。
 */
import type { KamskiConfig } from "./config.ts";
import { createRouter } from "./router.ts";
import {
  createRuntimeHandler,
  type RuntimeApp,
  type RuntimeEntry,
  type StaticResolver,
} from "./runtime.ts";

/** Workers Assets バインディングの、静的解決に使う部分だけの形。 */
export interface WorkerAssets {
  fetch(request: Request): Promise<Response>;
}

/**
 * アダプタが受け取る env。アダプタ自身が使うのは ASSETS だけで、
 * それ以外の bindings は生成エントリの bindEnv 経由で createCtx
 * へ届く（ページや load へは渡らない）。
 */
export interface WorkerEnv {
  ASSETS?: WorkerAssets;
  [binding: string]: unknown;
}

/** 生成エントリが createWorker へ渡すアプリの形（server.ts の組み立てと対）。 */
export interface WorkerApp {
  config: KamskiConfig;
  pages: string[];
  hasNotfound: boolean;
  hasError: boolean;
  entry: RuntimeEntry;
}

/** Workers のエントリとして export される fetch ハンドラの形。 */
export interface Worker {
  fetch(request: Request, env: WorkerEnv): Promise<Response>;
}

function createAssetsResolver(assets: WorkerAssets | undefined, request: Request): StaticResolver {
  return async (pathname: string): Promise<Response | null> => {
    if (assets === undefined) {
      return null;
    }
    const rel = pathname === "/" ? "index.html" : pathname.slice(1),
      candidates = pathname === "/" ? [rel] : [rel, `${rel}.html`, `${rel}/index.html`];
    // 候補の順序に意味があるため、逐次に引く（Node 版の findIndex と同じ規則）。
    for (const candidate of candidates) {
      const response = await assets.fetch(new Request(new URL(`/${candidate}`, request.url)));
      if (response.status !== 404) {
        return response;
      }
    }
    return null;
  };
}

export function createWorker(app: WorkerApp): Worker {
  const runtimeApp: RuntimeApp = {
    config: app.config,
    entry: app.entry,
    hasError: app.hasError,
    hasNotfound: app.hasNotfound,
    hooks: app.entry.hooks ?? null,
    pages: createRouter(app.pages.map((pattern) => ({ pattern, value: pattern }))),
  };
  return {
    async fetch(request: Request, env: WorkerEnv): Promise<Response> {
      // 生成エントリへ env を渡す。届け先は createCtx だけであり、
      // 受け付けは生成エントリ側で最初の1回だけのため、毎回でよい。
      app.entry.bindEnv?.(env);
      const handler = createRuntimeHandler(runtimeApp, createAssetsResolver(env.ASSETS, request));
      const response = await handler(request);
      return response;
    },
  };
}
