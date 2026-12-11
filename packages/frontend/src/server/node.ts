import { join, resolve } from "node:path";
import { listen } from "@kamski-js/backend/node";
import { buildAndLoadApp } from "../build/build.ts";
import { createRuntimeApp, createRuntimeHandler } from "../routing/runtime.ts";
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
      createRuntimeApp({
        config,
        entry,
        hasError: manifest.errorFile !== null,
        hasNotfound: manifest.notfoundFile !== null,
        pages: manifest.routes.map((route) => route.pattern),
      }),
      createStaticResolver(join(root, config.outDir)),
    );
  const server = await listen(handler, options);
  return server;
}
