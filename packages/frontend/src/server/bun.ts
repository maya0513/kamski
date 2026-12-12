import { join, resolve } from "node:path";
import type { ListenOptions, ServerHandle } from "@kamski-js/backend/node";
import {
  createRuntimeApp,
  createRuntimeHandler,
  type RuntimeApp,
  type RuntimeAppOptions,
} from "../routing/runtime.ts";
import { staticContentSecurityPolicy } from "../routing/csp.ts";
import { buildRuntimeApp } from "./built-app.ts";
import { createStaticResolver } from "./static-files.ts";

export type { ServerHandle } from "@kamski-js/backend/node";

export type BunServer = ServerHandle;

export type StartBunServerOptions = ListenOptions;

export interface BunApp extends RuntimeAppOptions {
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

function bunHandler(
  bun: BunLike,
  runtimeApp: RuntimeApp,
  staticDir: string,
): (request: Request) => Promise<Response> {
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
  return createRuntimeHandler(
    runtimeApp,
    createStaticResolver(staticDir, read, {
      csp: staticContentSecurityPolicy(runtimeApp.config.csp),
    }),
  );
}

export function createBunHandler(app: BunApp): (request: Request) => Promise<Response> {
  return bunHandler(bunGlobal(), createRuntimeApp(app), app.staticDir);
}

export async function startBunServer(
  rootInput: string,
  options?: StartBunServerOptions,
): Promise<ServerHandle> {
  const bun = bunGlobal();
  const root = resolve(rootInput);
  const { config, runtimeApp } = await buildRuntimeApp(root),
    handler = bunHandler(bun, runtimeApp, join(root, config.outDir));
  const server = bun.serve({ fetch: handler, hostname: "127.0.0.1", port: options?.port ?? 8080 });
  return {
    close: async (): Promise<void> => {
      await server.stop();
    },
    port: server.port,
  };
}
