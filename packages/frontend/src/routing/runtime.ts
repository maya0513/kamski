import {
  applyQueuedSetCookies,
  applyRequestId,
  canonicalPathname,
  healthResponse,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  type DispatchHooks,
  type HealthDeclaration,
} from "@kamski-js/core/internal";
import type { AnyJobsDeclaration, Lifecycle } from "@kamski-js/core";
import type { KamskiConfig } from "../config.ts";
import { firstPathSegment } from "../escape.ts";
import type { OgImageRenderer } from "../render/og-png.ts";
import { applyMiddleware, type Middleware } from "./middleware.ts";
import { ogImageResponse, ogImageRouteMatch } from "./og-route.ts";
import { errorResponse, notFoundResponse, outcomeToResponse } from "./page-response.ts";
import { createRouter, type Router } from "./router.ts";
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
  bindEnv?(env: unknown): void;
  drainJobs?: (() => Promise<void>) | undefined;
  endpointList?: readonly {
    file?: string | undefined;
    method?: string | undefined;
    path: string;
    rateLimitRejectsMissingIp?: boolean | undefined;
    transport?: readonly string[] | undefined;
  }[];
  executeBackend(request: Request): Promise<Response | null>;
  executeSocket?:
    | ((request: Request, transport: unknown) => Promise<SocketUpgradeResult>)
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

function splitLocale(
  config: KamskiConfig,
  pathname: string,
): { locale: string | undefined; routePath: string } | null {
  const { i18n } = config;
  if (i18n === undefined) {
    return { locale: undefined, routePath: pathname };
  }
  const first = firstPathSegment(pathname);
  if (i18n.locales.includes(first)) {
    if (first === i18n.defaultLocale && !i18n.prefixDefaultLocale) {
      return null;
    }
    return { locale: first, routePath: pathname.slice(first.length + 1) || "/" };
  }
  if (i18n.prefixDefaultLocale) {
    return null;
  }
  return { locale: i18n.defaultLocale, routePath: pathname };
}

function mutableCopy(response: Response): Response {
  return new Response(response.body, {
    headers: new Headers(response.headers),
    status: response.status,
    statusText: response.statusText,
  });
}

async function staticResponseFor(args: {
  app: RuntimeApp;
  pathname: string;
  request: Request;
  staticResolver: StaticResolver;
}): Promise<Response | null> {
  const { app, pathname, request, staticResolver } = args;
  if (request.method !== "GET" && request.method !== "HEAD") {
    return null;
  }
  const staticResponse = await staticResolver(pathname, request);
  if (staticResponse === null) {
    return null;
  }
  const response = app.entry.middleware === null ? staticResponse : mutableCopy(staticResponse);
  if (app.feedPaths?.has(pathname) === true) {
    const feed = mutableCopy(response);
    feed.headers.set("content-type", "application/rss+xml; charset=utf-8");
    return feed;
  }
  return response;
}

async function dispatchWithHooks(args: {
  entry: RuntimeEntry;
  errorPage(): Promise<Response>;
  finish(response: Response): Response;
  hooks: DispatchHooks;
  produce(onPagePhase: (() => void) | null): Promise<{ backend: boolean; response: Response }>;
  request: Request;
}): Promise<Response> {
  const { entry, hooks, request } = args,
    snapshot = requestSnapshot(request);
  const held: { ctx: unknown } = { ctx: undefined };
  let requestNotified = false;
  const notifyPageRequest = (): void => {
    if (!requestNotified) {
      requestNotified = true;
      notifyRequest(hooks, { ctx: held.ctx, snapshot });
    }
  };
  try {
    held.ctx = entry.getCtx === undefined ? undefined : await entry.getCtx();
    const { backend, response } = await args.produce(notifyPageRequest);
    if (backend) {
      return response;
    }
    notifyPageRequest();
    const identified = applyRequestId(args.finish(response), snapshot);
    notifyResponse(hooks, { ctx: held.ctx, response: identified, snapshot });
    return identified;
  } catch (error) {
    notifyError(hooks, { ctx: held.ctx, error, snapshot });
    return applyRequestId(args.finish(await args.errorPage()), snapshot);
  }
}

async function canonicalRedirect(args: {
  app: RuntimeApp;
  pathname: string;
  request: Request;
  search: string;
  staticResolver: StaticResolver;
}): Promise<Response | null> {
  const { app, pathname, request, search, staticResolver } = args;
  const split = splitLocale(app.config, pathname);
  const page = split !== null && app.pages.match(split.routePath) !== null;
  const og = ogImageRouteMatch({ config: app.config, pages: app.pages, pathname }) !== null;
  const feed = app.feedPaths?.has(pathname) === true;
  let staticFile = false;
  if (!page && !og && !feed) {
    staticFile = (await staticResolver(pathname, request)) !== null;
  }
  if (!page && !og && !feed && !staticFile) {
    return null;
  }
  return new Response(null, {
    headers: { location: `${pathname}${search}` },
    status: 308,
  });
}

export function createRuntimeHandler(
  app: RuntimeApp,
  staticResolver: StaticResolver,
): (request: Request) => Promise<Response> {
  const loaderSrc = app.loaderSrc ?? "/assets/client.js",
    pageOptions = { config: app.config, loaderSrc, stylesheets: app.stylesheets };
  return async (request) => {
    const url = new URL(request.url),
      pathname = canonicalPathname(url.pathname),
      { entry } = app,
      hooks = app.hooks ?? entry.hooks ?? null;
    const producePage = async (): Promise<Response> => {
      const staticResponse = await staticResponseFor({ app, pathname, request, staticResolver });
      if (staticResponse !== null) {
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
        const health = await healthResponse(entry.health, request, entry.getCtx);
        if (health !== null) {
          return { backend: false, response: health };
        }
      }
      const backend = await entry.executeBackend(request);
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
      const response =
        entry.middleware === null
          ? await producePage()
          : await applyMiddleware(entry.middleware, request, producePage);
      return { backend: false, response };
    };
    const finish = (response: Response): Response => applyQueuedSetCookies(request, response);
    const errorPage = async (): Promise<Response> => {
      const response = await errorResponse({
        ...pageOptions,
        fallbackText: "internal error",
        hasError: app.hasError,
        pathname,
        renderer: {
          renderRoute: async (pattern: string, path: string): Promise<RuntimeResult> => {
            const outcome = await entry.renderRoute(pattern, path, {}, app.config);
            return outcome;
          },
        },
      });
      return response;
    };
    if (hooks === null) {
      try {
        const { backend, response } = await produce(null);
        return backend ? response : finish(response);
      } catch {
        return finish(await errorPage());
      }
    }
    return dispatchWithHooks({ entry, errorPage, finish, hooks, produce, request });
  };
}
