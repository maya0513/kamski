/**
 * Node アダプタ：ランタイムの核（runtime.ts の fetch ハンドラ）を
 * node:http に載せる薄い層。起動時に SSG ビルドを行い（dist と生成
 * エントリのバンドルを用意する）、静的成果物は dist から読む。
 * 環境依存はこのファイルに閉じ込め、核には持ち込まない。将来の
 * Cloudflare Workers アダプタは、核と生成エントリをそのまま使い、
 * 静的解決を Workers Assets に替えた別のアダプタとして足す。
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildApp, loadAppConfig, scanFiles, type ServerEntryModule } from "./build.ts";
import { buildRouteManifest } from "./manifest.ts";
import { createRouter } from "./router.ts";
import { sendFetchResponse, toFetchRequest } from "@kamski-js/backend/node";
import { createRuntimeHandler } from "./runtime.ts";
import { createStaticResolver } from "./static-files.ts";

export interface RuntimeServer {
  port: number;
  close(): Promise<void>;
}

export async function startServer(
  rootInput: string,
  options?: { port?: number },
): Promise<RuntimeServer> {
  const root = resolve(rootInput);
  await buildApp(root);
  const config = await loadAppConfig(root),
    manifest = buildRouteManifest(await scanFiles(join(root, config.routesDir))),
    bundleFile = join(root, ".kamski", "server", "entry-server.js"),
    entry = (await import(pathToFileURL(bundleFile).href)) as ServerEntryModule,
    handler = createRuntimeHandler(
      {
        config,
        entry,
        hasError: manifest.errorFile !== null,
        hasNotfound: manifest.notfoundFile !== null,
        hooks: entry.hooks,
        pages: createRouter(manifest.routes.map((r) => ({ pattern: r.pattern, value: r.pattern }))),
      },
      createStaticResolver(join(root, config.outDir)),
    );
  const http: Server = createServer((req, res) => {
    (async (): Promise<void> => {
      const request = await toFetchRequest(req),
        response = await handler(request);
      await sendFetchResponse(req, res, response);
    })().catch(() => {
      // ハンドラ自体の外で起きた失敗の受け皿。本文には例外の
      // 中身を出さない（runtime.ts の errorResponse と同じ方針）。
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end("internal error");
    });
  });
  await new Promise<void>((resolvePromise, rejectPromise) => {
    http.once("error", rejectPromise);
    http.listen(options?.port ?? 8080, "127.0.0.1", resolvePromise);
  });
  const address = http.address() as AddressInfo,
    { port } = address;
  return {
    close: async (): Promise<void> => {
      await new Promise<void>((resolvePromise) => {
        http.close(() => {
          resolvePromise();
        });
        http.closeIdleConnections();
      });
    },
    port,
  };
}
