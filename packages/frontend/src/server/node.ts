import { join, resolve } from "node:path";
import { listen, type ListenOptions, type ServerHandle } from "@kamski-js/backend/node";
import { buildAndLoadApp } from "../build/build.ts";
import { createRuntimeApp, createRuntimeHandler } from "../routing/runtime.ts";
import { createStaticResolver } from "./static-files.ts";

export type { ServerHandle } from "@kamski-js/backend/node";

export type RuntimeServer = ServerHandle;

export type StartServerOptions = ListenOptions;

export async function startServer(
  rootInput: string,
  options?: StartServerOptions,
): Promise<ServerHandle> {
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
