import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { buildAndLoadApp } from "../build/build.ts";
import { createRouter } from "../routing/router.ts";
import { sendFetchResponse, toFetchRequest } from "@kamski-js/backend/node";
import { createRuntimeHandler } from "../routing/runtime.ts";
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
  const { config, entry, manifest } = await buildAndLoadApp(root),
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
