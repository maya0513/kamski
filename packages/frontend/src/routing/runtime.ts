import { navigationSpread } from "./navigation.ts";
import type { KamskiConfig } from "../config.ts";
import {
  applyQueuedSetCookies,
  hasHookCallbacks,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
  type DispatchHooks,
  type RequestSnapshot,
} from "@kamski-js/backend";
import type { PageMeta } from "./manifest.ts";
import type { Middleware } from "./middleware.ts";
import { type RenderedPage, renderDocument } from "../render/render.ts";
import { streamDocumentResponse } from "../render/stream-document.ts";
import type { IslandInstance } from "../render/island.ts";
import type { Router } from "./router.ts";

export interface RuntimeRendered {
  title: string;
  meta: PageMeta | undefined;
  page: RenderedPage;
}

export interface RuntimeStreamResult {
  title: string;
  meta: PageMeta | undefined;
  body: AsyncGenerator<string, IslandInstance[], undefined>;
}

export type RuntimeRenderResult =
  | RuntimeRendered
  | { stream: RuntimeStreamResult }
  | { skipped: true }
  | { redirect: { url: string; status: number } }
  | { notfound: true };

export interface RuntimeEntry {
  renderRuntimeRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    request: Request,
    config: KamskiConfig,
  ): Promise<RuntimeRenderResult>;
  renderRoute(
    pattern: string,
    pathname: string,
    params: Record<string, string>,
    config: KamskiConfig,
  ): Promise<RuntimeRenderResult>;
  executeBackend(request: Request): Promise<Response | null>;
  getCtx?(): Promise<unknown>;
  middleware: Middleware | null;
  bindEnv?(env: unknown): void;
  hooks?: DispatchHooks | null;
}

export interface RuntimeApp {
  config: KamskiConfig;
  pages: Router<string>;
  hasNotfound: boolean;
  hasError: boolean;
  entry: RuntimeEntry;
  hooks?: DispatchHooks | null;
}

export type StaticResolver = (pathname: string, request: Request) => Promise<Response | null>;

function hookCtx(app: RuntimeApp, snapshot: RequestSnapshot | null): Promise<unknown> | undefined {
  return snapshot === null ? undefined : app.entry.getCtx?.();
}

function textResponse(status: number, body: string): Response {
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8" },
    status,
  });
}

function documentResponse(app: RuntimeApp, status: number, rendered: RuntimeRendered): Response {
  const html = renderDocument({
    lang: app.config.lang,
    loaderSrc: "/assets/client.js",
    page: rendered.page,
    title: rendered.title,
    ...(rendered.meta === undefined ? {} : { meta: rendered.meta }),
    ...navigationSpread({
      islandCount: rendered.page.islands.length,
      loaderSrc: "/assets/client.js",
      navigation: app.config.clientNavigation === true,
    }),
  });
  return new Response(html, {
    headers: { "content-type": "text/html; charset=utf-8" },
    status,
  });
}

function redirectResponse(result: { url: string; status: number }): Response {
  return new Response(null, {
    headers: { location: result.url },
    status: result.status,
  });
}

async function notFoundResponse(app: RuntimeApp): Promise<Response> {
  if (!app.hasNotfound) {
    return textResponse(404, "not found");
  }
  const rendered = await app.entry.renderRoute("/404", "/404", {}, app.config);
  if (!("page" in rendered)) {
    return textResponse(404, "not found");
  }
  return documentResponse(app, 404, rendered);
}

async function errorResponse(app: RuntimeApp): Promise<Response> {
  let page: Response | null = null;
  if (app.hasError) {
    try {
      const rendered = await app.entry.renderRoute("/500", "/500", {}, app.config);
      if ("page" in rendered) {
        page = documentResponse(app, 500, rendered);
      }
    } catch {
      page = null;
    }
  }
  return page ?? textResponse(500, "internal error");
}

export function createRuntimeHandler(
  app: RuntimeApp,
  resolveStatic: StaticResolver,
): (request: Request) => Promise<Response> {
  const dispatch = async (request: Request, pathname: string): Promise<Response> => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return notFoundResponse(app);
    }
    const pageMatch = app.pages.match(pathname);
    if (pageMatch !== null) {
      const rendered = await app.entry.renderRuntimeRoute(
        pageMatch.pattern,
        pathname,
        pageMatch.params,
        request,
        app.config,
      );
      if ("stream" in rendered) {
        return streamDocumentResponse(rendered.stream, {
          lang: app.config.lang,
          loaderSrc: "/assets/client.js",
          navigation: app.config.clientNavigation === true,
        });
      }
      if ("page" in rendered) {
        return documentResponse(app, 200, rendered);
      }
      if ("redirect" in rendered) {
        return redirectResponse(rendered.redirect);
      }
      return notFoundResponse(app);
    }
    return notFoundResponse(app);
  };
  return async (request: Request): Promise<Response> => {
    const hooks = app.hooks ?? null,
      snapshot = hooks === null || !hasHookCallbacks(hooks) ? null : requestSnapshot(request);
    let ctx: unknown = null;
    try {
      ctx = await hookCtx(app, snapshot);
      const url = new URL(request.url);
      let { pathname } = url;
      if (pathname.length > 1 && pathname.endsWith("/")) {
        pathname = pathname.slice(0, -1);
      }
      const backendResponse = await app.entry.executeBackend(request);
      if (backendResponse !== null) {
        return applyQueuedSetCookies(request, backendResponse);
      }
      if (hooks !== null && snapshot !== null) {
        notifyRequest(hooks, { ctx, snapshot });
      }
      let response: Response | null = null;
      if (request.method === "GET" || request.method === "HEAD") {
        response = await resolveStatic(pathname, request);
      }
      if (response === null) {
        const run = async (): Promise<Response> => {
          const answered = await dispatch(request, pathname);
          return answered;
        };
        const { middleware } = app.entry;
        if (middleware === null) {
          response = await run();
        } else {
          const answered: unknown = await middleware(request, run);
          if (!(answered instanceof Response)) {
            throw new TypeError("middleware must return a Response");
          }
          response = answered;
        }
      }
      response = applyQueuedSetCookies(request, response);
      if (hooks !== null && snapshot !== null) {
        notifyResponse(hooks, { ctx, response, snapshot });
      }
      return response;
    } catch (error) {
      if (hooks !== null && snapshot !== null) {
        notifyError(hooks, { ctx, error, snapshot });
      }
      return applyQueuedSetCookies(request, await errorResponse(app));
    }
  };
}
