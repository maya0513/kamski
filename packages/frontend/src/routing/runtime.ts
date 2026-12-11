import type { KamskiConfig } from "../config.ts";
import type { DispatchHooks } from "@kamski-js/backend";
import type { Middleware } from "./middleware.ts";
import {
  applyMiddleware,
  errorResponse,
  notFoundResponse as notFoundPageResponse,
  outcomeToResponse,
  type PageResponseOptions,
} from "./page-response.ts";
import { createRouter, type Router } from "./router.ts";
import type { RuntimeRenderResult } from "./runtime-result.ts";
import { withHooks } from "./with-hooks.ts";

export type {
  RuntimeRendered,
  RuntimeRenderResult,
  RuntimeStreamResult,
} from "./runtime-result.ts";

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
  feedPaths?: readonly string[];
  hooks?: DispatchHooks | null;
}

export type StaticResolver = (pathname: string, request: Request) => Promise<Response | null>;

export interface RuntimeAppOptions {
  config: KamskiConfig;
  entry: RuntimeEntry;
  feedPaths?: readonly string[];
  hasError: boolean;
  hasNotfound: boolean;
  pages: readonly string[];
}

export function createRuntimeApp(args: RuntimeAppOptions): RuntimeApp {
  return {
    config: args.config,
    entry: args.entry,
    feedPaths: args.feedPaths ?? [],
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
    renderer: app.entry,
  });
  return response;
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
        renderer: app.entry,
      });
      if (response !== null) {
        return response;
      }
    }
    return notFoundResponse(app);
  };
  const produce = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    let { pathname } = url;
    if (pathname.length > 1 && pathname.endsWith("/")) {
      pathname = pathname.slice(0, -1);
    }
    let answered: Response | null = null;
    if (request.method === "GET" || request.method === "HEAD") {
      answered = await resolveStatic(pathname, request);
      const { feedPaths } = app;
      if (answered !== null && feedPaths?.includes(pathname) === true) {
        const headers = new Headers(answered.headers);
        headers.set("content-type", "application/rss+xml; charset=utf-8");
        answered = new Response(answered.body, {
          headers,
          status: answered.status,
          statusText: answered.statusText,
        });
      }
    }
    if (answered !== null) {
      return answered;
    }
    if (app.entry.middleware === null) {
      return dispatch(request, pathname);
    }
    const run = async (): Promise<Response> => {
      const dispatched = await dispatch(request, pathname);
      return dispatched;
    };
    return applyMiddleware(app.entry.middleware, request, run);
  };
  const error = async (): Promise<Response> => {
    const answered = await errorResponse({
      ...pageOptions(app),
      fallbackText: "internal error",
      hasError: app.hasError,
      renderer: app.entry,
    });
    return answered;
  };
  return async (request: Request): Promise<Response> => {
    const response = await withHooks({
      entry: app.entry,
      errorResponse: error,
      hooks: app.hooks ?? null,
      produce,
      request,
    });
    return response;
  };
}
