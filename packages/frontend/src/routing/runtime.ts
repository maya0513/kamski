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
import {
  applyMiddleware,
  documentResponse,
  notFoundResponse as notFoundPageResponse,
  outcomeToResponse,
  textResponse,
  type PageResponseOptions,
} from "./page-response.ts";
import type { RenderedPage } from "../render/render.ts";
import type { IslandInstance } from "../render/island.ts";
import { createRouter, type Router } from "./router.ts";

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

export function createRuntimeApp(args: {
  config: KamskiConfig;
  entry: RuntimeEntry;
  hasError: boolean;
  hasNotfound: boolean;
  pages: readonly string[];
}): RuntimeApp {
  return {
    config: args.config,
    entry: args.entry,
    hasError: args.hasError,
    hasNotfound: args.hasNotfound,
    hooks: args.entry.hooks ?? null,
    pages: createRouter(args.pages.map((pattern) => ({ pattern, value: pattern }))),
  };
}

export function staticFileCandidates(pathname: string): string[] {
  if (pathname === "/") {
    return ["index.html"];
  }
  const rel = pathname.slice(1);
  return [rel, `${rel}.html`, `${rel}/index.html`];
}

function pageOptions(app: RuntimeApp): PageResponseOptions {
  return { config: app.config, loaderSrc: "/assets/client.js" };
}

async function notFoundResponse(app: RuntimeApp): Promise<Response> {
  const response = await notFoundPageResponse({
    ...pageOptions(app),
    hasNotfound: app.hasNotfound,
    render404: async () => {
      const rendered = await app.entry.renderRoute("/404", "/404", {}, app.config);
      return rendered;
    },
  });
  return response;
}

async function errorResponse(app: RuntimeApp): Promise<Response> {
  let page: Response | null = null;
  if (app.hasError) {
    try {
      const rendered = await app.entry.renderRoute("/500", "/500", {}, app.config);
      if ("page" in rendered) {
        page = documentResponse({ ...pageOptions(app), rendered, status: 500 });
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
      const response = await outcomeToResponse({
        ...pageOptions(app),
        hasNotfound: app.hasNotfound,
        outcome: rendered,
        render404: async () => {
          const notFound = await app.entry.renderRoute("/404", "/404", {}, app.config);
          return notFound;
        },
      });
      if (response !== null) {
        return response;
      }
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
        response = await applyMiddleware(app.entry.middleware, request, run);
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
