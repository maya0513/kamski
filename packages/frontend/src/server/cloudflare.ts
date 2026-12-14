import { clientIpFromHeaderValue, setClientIp } from "@kamski-js/core/internal";
import { staticContentSecurityPolicy } from "../routing/csp.ts";
import { applyStaticHeaders } from "../routing/security-headers.ts";
import {
  createRuntimeApp,
  createRuntimeHandler,
  staticFileCandidates,
  type RuntimeAppOptions,
  type StaticResolver,
} from "../routing/runtime.ts";

export interface WorkerAssets {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS?: WorkerAssets;
  [binding: string]: unknown;
}

export type WorkerApp = RuntimeAppOptions;

export interface Worker {
  fetch(request: Request, env: WorkerEnv): Promise<Response>;
}

const MAX_NEGATIVE_CACHE_ENTRIES = 512;

function createAssetsResolver(
  assets: WorkerAssets | undefined,
  app: ReturnType<typeof createRuntimeApp>,
): StaticResolver {
  const misses = new Set<string>();
  return async (pathname: string, _request: Request): Promise<Response | null> => {
    if (assets === undefined || pathname === "/_headers" || pathname === "/_redirects") {
      return null;
    }
    if (misses.has(pathname)) {
      return null;
    }
    const candidates = staticFileCandidates(pathname);
    for (const candidate of candidates) {
      const encoded = candidate
          .split("/")
          .map((part) => encodeURIComponent(part))
          .join("/"),
        assetUrl = new URL(`/${encoded}`, "https://assets.invalid"),
        response = await assets.fetch(new Request(assetUrl));
      if (response.status !== 404) {
        return applyStaticHeaders({
          assetPath: candidate,
          csp: staticContentSecurityPolicy(app.config.csp),
          pathname,
          response,
          rules: app.staticHeaderRules ?? [],
        });
      }
    }
    if (!misses.has(pathname)) {
      if (misses.size >= MAX_NEGATIVE_CACHE_ENTRIES) {
        misses.delete(String(misses.keys().next().value));
      }
      misses.add(pathname);
    }
    return null;
  };
}

export function createWorker(app: WorkerApp): Worker {
  const runtimeApp = createRuntimeApp(app);
  const handlers = new WeakMap<WorkerAssets, (request: Request) => Promise<Response>>(),
    noAssetsHandler = createRuntimeHandler(runtimeApp, createAssetsResolver(undefined, runtimeApp));
  return {
    async fetch(request: Request, env: WorkerEnv): Promise<Response> {
      const trustedHeader = app.config.trustedClientIpHeader;
      if (trustedHeader !== undefined) {
        const ip = clientIpFromHeaderValue(request.headers.get(trustedHeader));
        if (ip !== undefined) {
          setClientIp(request, ip);
        }
      }
      app.entry.bindEnv?.(env);
      const assets = env.ASSETS;
      if (assets === undefined) {
        return noAssetsHandler(request);
      }
      let handler = handlers.get(assets);
      if (handler === undefined) {
        handler = createRuntimeHandler(runtimeApp, createAssetsResolver(assets, runtimeApp));
        handlers.set(assets, handler);
      }
      const response = await handler(request);
      return response;
    },
  };
}
