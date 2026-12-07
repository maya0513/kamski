/**
 * Deno アダプタ：ランタイムの核（runtime.ts の fetch ハンドラ）を
 * Deno.serve に載せる薄い層。Node アダプタ（server.ts）・Bun
 * アダプタ（bun.ts）と対の形であり、違うのは入口と静的解決
 * （Deno.readFile）だけである。入口の契約は他アダプタと揃える：
 * startDenoServer は起動時に SSG ビルドを行い、生成エントリと
 * dist を用意してから配信する。createDenoHandler は、組み立て
 * 済みのアプリと静的ディレクトリから fetch ハンドラだけを作る。
 *
 * Deno のグローバルは実行時にだけ存在するため、globalThis から
 * 引く。Deno でない環境で import された場合は、サーブを始める
 * 時点で明示的に落とす。実行には読み取りとネットの許可が要る
 * （deno run --allow-read --allow-net 等）。
 */
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildApp, loadAppConfig, scanFiles, type ServerEntryModule } from "./build.ts";
import type { KamskiConfig } from "./config.ts";
import { buildRouteManifest } from "./manifest.ts";
import { createRouter } from "./router.ts";
import { createRuntimeHandler, type RuntimeApp, type RuntimeEntry } from "./runtime.ts";
import { createStaticResolver } from "./static-files.ts";

export interface DenoServer {
  port: number;
  close(): Promise<void>;
}

/** CreateDenoHandler が受け取る、組み立て済みのアプリ（bun.ts の BunApp と対）。 */
export interface DenoApp {
  config: KamskiConfig;
  pages: string[];
  hasNotfound: boolean;
  hasError: boolean;
  entry: RuntimeEntry;
  /** 静的成果物の置き場（dist）。Deno.readFile で解決する。 */
  staticDir: string;
}

interface DenoServerLike {
  addr: { port: number };
  shutdown(): Promise<void>;
}

interface DenoLike {
  readFile(path: string): Promise<Uint8Array>;
  serve(
    options: { hostname: string; port: number },
    handler: (request: Request) => Promise<Response>,
  ): DenoServerLike;
}

function denoGlobal(): DenoLike {
  const deno = (globalThis as { Deno?: DenoLike }).Deno;
  if (deno === undefined) {
    throw new Error(
      "@kamski-js/frontend/deno must run on the Deno runtime (global Deno not found)",
    );
  }
  return deno;
}

/** 組み立て済みのアプリから fetch ハンドラを作る。静的解決は Deno.readFile が担う。 */
export function createDenoHandler(app: DenoApp): (request: Request) => Promise<Response> {
  const deno = denoGlobal();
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
      return await deno.readFile(path);
    } catch {
      return null;
    }
  };
  return createRuntimeHandler(runtimeApp, createStaticResolver(app.staticDir, read));
}

/** Node アダプタの startServer と同じ入口：ビルドしてから Deno.serve で listen する。 */
export async function startDenoServer(
  rootInput: string,
  options?: { port?: number },
): Promise<DenoServer> {
  const deno = denoGlobal();
  const root = resolve(rootInput);
  await buildApp(root);
  const config = await loadAppConfig(root),
    manifest = buildRouteManifest(await scanFiles(join(root, config.routesDir))),
    bundleFile = join(root, ".kamski", "server", "entry-server.js"),
    entry = (await import(pathToFileURL(bundleFile).href)) as ServerEntryModule,
    handler = createDenoHandler({
      config,
      entry,
      hasError: manifest.errorFile !== null,
      hasNotfound: manifest.notfoundFile !== null,
      pages: manifest.routes.map((route) => route.pattern),
      staticDir: join(root, config.outDir),
    });
  const server = deno.serve({ hostname: "127.0.0.1", port: options?.port ?? 8080 }, handler);
  return {
    close: async (): Promise<void> => {
      await server.shutdown();
    },
    port: server.addr.port,
  };
}
