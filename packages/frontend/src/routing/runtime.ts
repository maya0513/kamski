import {
  applyQueuedSetCookies,
  beginRequestScope,
  canonicalPathname,
  flushAfter,
  healthResponse,
  withScopeSpan,
  type DispatchHooks,
  type ExecutionContextLike,
  type HealthDeclaration,
} from "@kamski-js/core/internal";
import type { AnyJobsDeclaration, Lifecycle } from "@kamski-js/core";
import type { KamskiConfig } from "../config.ts";
import type { OgImageRenderer } from "../render/og-png.ts";
import { applyMiddleware, type Middleware } from "./middleware.ts";
import { ogImageResponse } from "./og-route.ts";
import { notFoundResponse, outcomeToResponse } from "./page-response.ts";
import { createRouter, type Router } from "./router.ts";
import {
  canonicalRedirect,
  dispatchWithHooks,
  errorPageResponse,
  labelHealth,
  splitLocale,
  staticResponseFor,
} from "./runtime-dispatch.ts";
import type { RuntimeResult } from "./runtime-result.ts";

export type { RuntimeStreamResult } from "./runtime-result.ts";

export type { RuntimeResult } from "./runtime-result.ts";
export { staticFileCandidates } from "../server/static-file-names.ts";

export type SocketUpgradeResult =
  | boolean
  | null
  | { accepted: true; headers: Record<string, string>; setCookies: string[] }
  | { response: Response };

export interface RuntimeEntry {
  bindEnv?(
    env: unknown,
    options?: { bindings?: unknown; production?: boolean; runtime?: string },
  ): void;
  declaredPlatform?:
    | { bindings: { kind: string; name: string }[]; clientEnvKeys: string[]; envKeys: string[] }
    | undefined;
  getClientEnv?: (() => Record<string, unknown>) | undefined;
  drainJobs?: (() => Promise<void>) | undefined;
  endpointList?: readonly {
    file?: string | undefined;
    method?: string | undefined;
    path: string;
    rateLimitRejectsMissingIp?: boolean | undefined;
    transport?: readonly string[] | undefined;
  }[];
  executeBackend(request: Request, execution?: ExecutionContextLike): Promise<Response | null>;
  executeSocket?:
    | ((
        request: Request,
        transport: unknown,
        execution?: ExecutionContextLike,
      ) => Promise<SocketUpgradeResult>)
    | undefined;
  getCtx?: (() => Promise<unknown>) | undefined;
  health?: HealthDeclaration<never> | null | undefined;
  hooks?: DispatchHooks | null | undefined;
  jobs?: AnyJobsDeclaration | null | undefined;
  lifecycle?: Lifecycle | null | undefined;
  middleware: Middleware | null;
  renderRoute(
    pattern: string,
    pathname: string,
    params?: Record<string, string | string[]>,
    config?: KamskiConfig,
  ): Promise<RuntimeResult>;
  renderRuntimeRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string | string[]>,
    request: Request,
    config: KamskiConfig,
  ): Promise<RuntimeResult>;
}

export interface RuntimeApp {
  config: KamskiConfig;
  entry: RuntimeEntry;
  feedPaths?: ReadonlySet<string> | undefined;
  hasError: boolean;
  hasNotfound: boolean;
  hooks?: DispatchHooks | null | undefined;
  loaderSrc?: string | undefined;
  ogImageRenderer?: OgImageRenderer | undefined;
  pages: Router<string>;
  stylesheets?: readonly string[] | undefined;
}

export type StaticResolver = (
  pathname: string,
  request: Request,
) => Promise<Response | null> | Response | null;

export function createRuntimeApp(args: {
  config: KamskiConfig;
  entry: RuntimeEntry;
  feedPaths?: readonly string[] | undefined;
  hasError: boolean;
  hasNotfound: boolean;
  hooks?: DispatchHooks | null | undefined;
  loaderSrc?: string | undefined;
  ogImageRenderer?: OgImageRenderer | undefined;
  pages: readonly string[];
  stylesheets?: readonly string[] | undefined;
}): RuntimeApp {
  const health = args.entry.health ?? null;
  if (health !== null) {
    const taken = new Set([
      ...args.pages,
      ...(args.entry.endpointList ?? []).map((endpoint) => endpoint.path),
    ]);
    for (const path of [health.livenessPath, health.readinessPath]) {
      if (taken.has(path)) {
        throw new Error(
          `health path ${path} conflicts with a declared page or endpoint: declare the health paths elsewhere`,
        );
      }
    }
  }
  return {
    config: args.config,
    entry: args.entry,
    feedPaths: args.feedPaths === undefined ? undefined : new Set(args.feedPaths),
    hasError: args.hasError,
    hasNotfound: args.hasNotfound,
    hooks: args.hooks ?? args.entry.hooks ?? null,
    loaderSrc: args.loaderSrc,
    ogImageRenderer: args.ogImageRenderer,
    pages: createRouter(args.pages.map((pattern) => ({ pattern, value: pattern }))),
    stylesheets: args.stylesheets,
  };
}

export function createRuntimeHandler(
  app: RuntimeApp,
  staticResolver: StaticResolver,
): (request: Request, execution?: ExecutionContextLike) => Promise<Response> {
  const loaderSrc = app.loaderSrc ?? "/assets/client.js",
    pageOptions = { config: app.config, loaderSrc, stylesheets: app.stylesheets };
  return async (request, execution) => {
    const scope = beginRequestScope(request, { execution, transport: "page" });
    const url = new URL(request.url),
      pathname = canonicalPathname(url.pathname),
      { entry } = app,
      hooks = app.hooks ?? entry.hooks ?? null;
    const producePage = async (): Promise<Response> => {
      const staticResponse = await staticResponseFor({ app, pathname, request, staticResolver });
      if (staticResponse !== null) {
        scope.transport = "static";
        scope.route = "unmatched";
        return staticResponse;
      }
      const renderer = {
        renderRoute: async (pattern: string, path: string): Promise<RuntimeResult> => {
          const outcome = await entry.renderRoute(pattern, path, {}, app.config);
          return outcome;
        },
      };
      if (request.method !== "GET" && request.method !== "HEAD") {
        return notFoundResponse({
          ...pageOptions,
          hasNotfound: app.hasNotfound,
          pathname,
          renderer,
        });
      }
      const split = splitLocale(app.config, pathname);
      if (split === null) {
        return notFoundResponse({
          ...pageOptions,
          hasNotfound: app.hasNotfound,
          pathname,
          renderer,
        });
      }
      const match = app.pages.match(split.routePath);
      if (match !== null) {
        scope.route = match.pattern;
        scope.transport = "page";
        const outcome = await entry.renderRuntimeRoute(
            match.pattern,
            pathname,
            match.params,
            request,
            app.config,
          ),
          response = await outcomeToResponse({
            ...pageOptions,
            hasNotfound: app.hasNotfound,
            outcome,
            pathname,
            renderer,
          });
        if (response !== null) {
          return response;
        }
      }
      const og = await ogImageResponse({
        config: app.config,
        pages: app.pages,
        pathname,
        renderPage: async (ogMatch) => {
          scope.route = ogMatch.pattern;
          scope.transport = "page";
          const outcome = await entry.renderRuntimeRoute(
            ogMatch.pattern,
            pathname,
            ogMatch.params,
            request,
            app.config,
          );
          return outcome;
        },
        renderer: app.ogImageRenderer,
        request,
      });
      if (og !== null) {
        return og;
      }
      return notFoundResponse({
        ...pageOptions,
        hasNotfound: app.hasNotfound,
        pathname,
        renderer,
      });
    };
    const produce = async (
      onPagePhase: (() => void) | null,
    ): Promise<{ backend: boolean; response: Response }> => {
      if (entry.health !== null && entry.health !== undefined) {
        labelHealth(scope, entry, pathname);
        const health = await healthResponse(entry.health, request, entry.getCtx);
        if (health !== null) {
          return { backend: false, response: health };
        }
      }
      const backend = await entry.executeBackend(request, execution);
      if (backend !== null) {
        return { backend: true, response: backend };
      }
      if (pathname !== url.pathname) {
        const redirect = await canonicalRedirect({
          app,
          pathname,
          request,
          search: url.search,
          staticResolver,
        });
        if (redirect !== null) {
          return { backend: false, response: redirect };
        }
      }
      onPagePhase?.();
      const { middleware } = entry;
      const response =
        middleware === null
          ? await producePage()
          : await withScopeSpan(scope, "http.middleware", {}, async () => {
              const produced = await applyMiddleware(middleware, request, producePage);
              return produced;
            });
      return { backend: false, response };
    };
    const finish = (response: Response): Response => applyQueuedSetCookies(request, response);
    const errorPage = errorPageResponse.bind(null, { app, pageOptions, pathname });
    if (hooks === null) {
      try {
        const { backend, response } = await produce(null);
        if (!backend) {
          flushAfter(scope);
        }
        return backend ? response : finish(response);
      } catch {
        const response = finish(await errorPage());
        flushAfter(scope);
        return response;
      }
    }
    return dispatchWithHooks({ entry, errorPage, finish, hooks, produce, request, scope });
  };
}
