/**
 * Bun アダプタ：ランタイムの核（runtime.ts の fetch ハンドラ）を
 * Bun.serve に載せる薄い層。Node アダプタ（server.ts）・Workers
 * アダプタ（cloudflare.ts）と対の形であり、違うのは入口と静的
 * 解決（Bun.file）だけである。入口の契約は他アダプタと揃える：
 * startBunServer は起動時に SSG ビルドを行い、生成エントリと
 * dist を用意してから配信する。createBunHandler は、組み立て
 * 済みのアプリと静的ディレクトリから fetch ハンドラだけを作る
 * （createWorker と同じ位置づけ）。
 *
 * Bun のグローバル（Bun.serve / Bun.file）は実行時にだけ存在
 * するため、globalThis から引く。Bun でない環境で import された
 * 場合は、サーブを始める時点で明示的に落とす。
 */
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildApp, loadAppConfig, scanFiles, type ServerEntryModule } from "./build.ts";
import type { KamskiConfig } from "./config.ts";
import { buildRouteManifest } from "./manifest.ts";
import { createRouter } from "./router.ts";
import { createRuntimeHandler, type RuntimeApp, type RuntimeEntry } from "./runtime.ts";
import { createStaticResolver } from "./static-files.ts";

export interface BunServer {
  port: number;
  close(): Promise<void>;
}

/** CreateBunHandler が受け取る、組み立て済みのアプリ（createWorker の WorkerApp と対）。 */
export interface BunApp {
  config: KamskiConfig;
  pages: string[];
  hasNotfound: boolean;
  hasError: boolean;
  entry: RuntimeEntry;
  /** 静的成果物の置き場（dist）。Bun.file で解決する。 */
  staticDir: string;
}

interface BunFileLike {
  exists(): Promise<boolean>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

interface BunServerLike {
  port: number;
  stop(): void | Promise<void>;
}

interface BunLike {
  file(path: string): BunFileLike;
  serve(options: {
    fetch(request: Request): Promise<Response>;
    hostname: string;
    port: number;
  }): BunServerLike;
}

function bunGlobal(): BunLike {
  const bun = (globalThis as { Bun?: BunLike }).Bun;
  if (bun === undefined) {
    throw new Error("@kamski-js/frontend/bun must run on the Bun runtime (global Bun not found)");
  }
  return bun;
}

/** 組み立て済みのアプリから fetch ハンドラを作る。静的解決は Bun.file が担う。 */
export function createBunHandler(app: BunApp): (request: Request) => Promise<Response> {
  const bun = bunGlobal();
  const runtimeApp: RuntimeApp = {
    config: app.config,
    entry: app.entry,
    hasError: app.hasError,
    hasNotfound: app.hasNotfound,
    hooks: app.entry.hooks ?? null,
    pages: createRouter(app.pages.map((pattern) => ({ pattern, value: pattern }))),
  };
  const read = async (path: string): Promise<Uint8Array | null> => {
    try {
      const file = bun.file(path);
      if (!(await file.exists())) {
        return null;
      }
      return new Uint8Array(await file.arrayBuffer());
    } catch {
      // ディレクトリ等、存在しても読めないパスは「無い」と同じ扱い
      // にする（Node／Deno の読み込みと同じ規則）。
      return null;
    }
  };
  return createRuntimeHandler(runtimeApp, createStaticResolver(app.staticDir, read));
}

/** Node アダプタの startServer と同じ入口：ビルドしてから Bun.serve で listen する。 */
export async function startBunServer(
  rootInput: string,
  options?: { port?: number },
): Promise<BunServer> {
  const bun = bunGlobal();
  const root = resolve(rootInput);
  await buildApp(root);
  const config = await loadAppConfig(root),
    manifest = buildRouteManifest(await scanFiles(join(root, config.routesDir))),
    bundleFile = join(root, ".kamski", "server", "entry-server.js"),
    entry = (await import(pathToFileURL(bundleFile).href)) as ServerEntryModule,
    handler = createBunHandler({
      config,
      entry,
      hasError: manifest.errorFile !== null,
      hasNotfound: manifest.notfoundFile !== null,
      pages: manifest.routes.map((route) => route.pattern),
      staticDir: join(root, config.outDir),
    });
  const server = bun.serve({ fetch: handler, hostname: "127.0.0.1", port: options?.port ?? 8080 });
  return {
    close: async (): Promise<void> => {
      await server.stop();
    },
    port: server.port,
  };
}
