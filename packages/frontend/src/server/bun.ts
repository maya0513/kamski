import { join, resolve } from "node:path";
import type { ListenOptions, ServerHandle } from "@kamski-js/backend/node";
import { buildAndLoadApp } from "../build/build.ts";
import type { KamskiConfig } from "../config.ts";
import { createRuntimeApp, createRuntimeHandler, type RuntimeEntry } from "../routing/runtime.ts";
import { createStaticResolver } from "./static-files.ts";

export type { ServerHandle } from "@kamski-js/backend/node";

export type BunServer = ServerHandle;

export type StartBunServerOptions = ListenOptions;

export interface BunApp {
  config: KamskiConfig;
  pages: string[];
  hasNotfound: boolean;
  hasError: boolean;
  entry: RuntimeEntry;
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

export function createBunHandler(app: BunApp): (request: Request) => Promise<Response> {
  const bun = bunGlobal();
  const runtimeApp = createRuntimeApp({
    config: app.config,
    entry: app.entry,
    hasError: app.hasError,
    hasNotfound: app.hasNotfound,
    pages: app.pages,
  });
  const read = async (path: string): Promise<Uint8Array | null> => {
    try {
      const file = bun.file(path);
      if (!(await file.exists())) {
        return null;
      }
      return new Uint8Array(await file.arrayBuffer());
    } catch {
      return null;
    }
  };
  return createRuntimeHandler(runtimeApp, createStaticResolver(app.staticDir, read));
}

export async function startBunServer(
  rootInput: string,
  options?: StartBunServerOptions,
): Promise<ServerHandle> {
  const bun = bunGlobal();
  const root = resolve(rootInput);
  const { config, entry, manifest } = await buildAndLoadApp(root),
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
