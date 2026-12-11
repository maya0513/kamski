import type { KamskiConfig } from "../config.ts";
import {
  createRuntimeApp,
  createRuntimeHandler,
  staticFileCandidates,
  type RuntimeEntry,
  type StaticResolver,
} from "../routing/runtime.ts";

export interface WorkerAssets {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS?: WorkerAssets;
  [binding: string]: unknown;
}

export interface WorkerApp {
  config: KamskiConfig;
  pages: string[];
  hasNotfound: boolean;
  hasError: boolean;
  entry: RuntimeEntry;
}

export interface Worker {
  fetch(request: Request, env: WorkerEnv): Promise<Response>;
}

function createAssetsResolver(assets?: WorkerAssets): StaticResolver {
  return async (pathname: string, request: Request): Promise<Response | null> => {
    if (assets === undefined) {
      return null;
    }
    const candidates = staticFileCandidates(pathname);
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
  const runtimeApp = createRuntimeApp({
    config: app.config,
    entry: app.entry,
    hasError: app.hasError,
    hasNotfound: app.hasNotfound,
    pages: app.pages,
  });
  const handlers = new WeakMap<WorkerAssets, (request: Request) => Promise<Response>>(),
    noAssetsHandler = createRuntimeHandler(runtimeApp, createAssetsResolver());
  return {
    async fetch(request: Request, env: WorkerEnv): Promise<Response> {
      app.entry.bindEnv?.(env);
      const assets = env.ASSETS;
      if (assets === undefined) {
        return noAssetsHandler(request);
      }
      let handler = handlers.get(assets);
      if (handler === undefined) {
        handler = createRuntimeHandler(runtimeApp, createAssetsResolver(assets));
        handlers.set(assets, handler);
      }
      const response = await handler(request);
      return response;
    },
  };
}
