import {
  applyRequestId,
  flushAfter,
  notifyAfterError,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  scopedCtx,
  type DispatchHooks,
  type RequestScope,
} from "@kamski-js/core/internal";
import type { KamskiConfig } from "../config.ts";
import { firstPathSegment } from "../escape.ts";
import { ogImageRouteMatch } from "./og-route.ts";
import { errorResponse, type PageResponseOptions } from "./page-response.ts";
import type { RuntimeApp, RuntimeEntry, RuntimeResult, StaticResolver } from "./runtime.ts";

export function splitLocale(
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

export async function staticResponseFor(args: {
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

export async function dispatchWithHooks(args: {
  entry: RuntimeEntry;
  errorPage(): Promise<Response>;
  finish(response: Response): Response;
  hooks: DispatchHooks;
  produce(onPagePhase: (() => void) | null): Promise<{ backend: boolean; response: Response }>;
  request: Request;
  scope: RequestScope;
}): Promise<Response> {
  const { entry, hooks, request, scope } = args,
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
    const baseCtx = entry.getCtx === undefined ? undefined : await entry.getCtx();
    held.ctx = scopedCtx(baseCtx, scope);
    if (hooks.onAfterError !== undefined) {
      scope.onAfterError = (error, info): void => {
        notifyAfterError(hooks, { ctx: held.ctx, error, info, snapshot });
      };
    }
    const { backend, response } = await args.produce(notifyPageRequest);
    if (backend) {
      return response;
    }
    notifyPageRequest();
    const identified = applyRequestId(args.finish(response), snapshot);
    notifyResponse(hooks, { ctx: held.ctx, response: identified, snapshot });
    flushAfter(scope);
    return identified;
  } catch (error) {
    notifyError(hooks, { ctx: held.ctx, error, snapshot });
    const identified = applyRequestId(args.finish(await args.errorPage()), snapshot);
    flushAfter(scope);
    return identified;
  }
}

export async function canonicalRedirect(args: {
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

export async function errorPageResponse(args: {
  app: RuntimeApp;
  pageOptions: PageResponseOptions;
  pathname: string;
}): Promise<Response> {
  const { app, pageOptions, pathname } = args;
  const response = await errorResponse({
    ...pageOptions,
    fallbackText: "internal error",
    hasError: app.hasError,
    pathname,
    renderer: {
      renderRoute: async (pattern: string, path: string): Promise<RuntimeResult> => {
        const outcome = await app.entry.renderRoute(pattern, path, {}, app.config);
        return outcome;
      },
    },
  });
  return response;
}

export function labelHealth(scope: RequestScope, entry: RuntimeEntry, pathname: string): void {
  if (
    entry.health !== null &&
    entry.health !== undefined &&
    (pathname === entry.health.livenessPath || pathname === entry.health.readinessPath)
  ) {
    scope.route = pathname;
    scope.transport = "health";
  }
}
