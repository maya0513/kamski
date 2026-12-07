/**
 * Cloudflare Workers アダプタ：ランタイムの核（runtime.ts の fetch
 * ハンドラ）を Workers の fetch 契約に載せる薄い層。Node アダプタ
 * （server.ts）と対の形であり、違うのは入口と静的解決だけである。
 * 静的成果物は Workers Assets のバインディング（env.ASSETS）から
 * 引き、候補の順序は Node 版と同じ [rel, rel.html, rel/index.html]
 * （"/" は index.html のみ）。env はアダプタ自身が ASSETS を引く
 * ためだけに使い、ページ・middleware へは渡さない（バイン
 * ディングを利用側コードへ公開しない）。実行経路に Node の API は
 * 使わない（celld の Node 互換は Partial であり、Workers の形に
 * 合わせることがそのまま celld 互換の条件になる）。
 *
 * Workers で配信できるのはフロントだけのアプリに限る。エンド
 * ポイントや load を使うアプリの Worker 出力はビルドが作らない
 * （build.ts が理由を報告して省く）ため、生成エントリの
 * executeBackend は常に null を返す前提でよい。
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

/** アダプタが受け取る env。使うのは ASSETS だけである。 */
export interface WorkerEnv {
  ASSETS?: WorkerAssets;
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
    pages: createRouter(app.pages.map((pattern) => ({ pattern, value: pattern }))),
  };
  return {
    async fetch(request: Request, env: WorkerEnv): Promise<Response> {
      const handler = createRuntimeHandler(runtimeApp, createAssetsResolver(env.ASSETS, request));
      const response = await handler(request);
      return response;
    },
  };
}
