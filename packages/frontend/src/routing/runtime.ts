import type { KamskiConfig } from "../config.ts";
import type {
  DispatchHooks,
  HealthDeclaration,
  JobsDeclaration,
  Lifecycle,
  SocketTransport,
  SocketUpgradeResult,
} from "@kamski-js/core";
import type { Middleware } from "./middleware.ts";
import {
  applyMiddleware,
  errorResponse,
  notFoundResponse as notFoundPageResponse,
  outcomeToResponse,
} from "./page-response.ts";
import { createRouter, type Router } from "./router.ts";
import type { RuntimeRenderResult } from "./runtime-result.ts";
import { withHooks } from "./with-hooks.ts";
import { splitLocalePath } from "@kamski-js/i18n";
import { ogImageResponse } from "./og-route.ts";
import type { OgImageRenderer } from "../render/og-png.ts";
import type { StaticHeaderRule } from "./security-headers.ts";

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
  executeSocket?:
    | ((request: Request, transport: SocketTransport) => Promise<SocketUpgradeResult>)
    | undefined;
  getCtx?(): Promise<unknown>;
  middleware: Middleware | null;
  bindEnv?(env: unknown): void;
  hooks?: DispatchHooks | null;
  health?: HealthDeclaration<never> | null;
  lifecycle?: Lifecycle | null;
  jobs?: JobsDeclaration<never> | null;
  endpointList?: readonly { path: string }[];
}

export interface RuntimeApp {
  config: KamskiConfig;
  ogImageRenderer?: OgImageRenderer | undefined;
  staticHeaderRules?: readonly StaticHeaderRule[] | undefined;
  pages: Router<string>;
  hasNotfound: boolean;
  hasError: boolean;
  entry: RuntimeEntry;
  feedPaths?: ReadonlySet<string>;
  hooks?: DispatchHooks | null;
  stylesheets?: readonly string[] | undefined;
}

export type StaticResolver = (
  pathname: string,
  request: Request,
) => Promise<Response | null> | Response | null;

export interface RuntimeAppOptions {
  config: KamskiConfig;
  ogImageRenderer?: OgImageRenderer | undefined;
  staticHeaderRules?: readonly StaticHeaderRule[] | undefined;
  entry: RuntimeEntry;
  feedPaths?: readonly string[];
  hasError: boolean;
  hasNotfound: boolean;
  pages: readonly string[];
  stylesheets?: readonly string[] | undefined;
}

export function createRuntimeApp(args: RuntimeAppOptions): RuntimeApp {
  const health = args.entry.health ?? null;
  if (health !== null) {
    for (const path of [health.livenessPath, health.readinessPath]) {
      if (
        args.pages.includes(path) ||
        (args.entry.endpointList ?? []).some((endpoint) => endpoint.path === path)
      ) {
        throw new Error(
          `health path ${path} conflicts with a declared page or endpoint: declare the health path on a free path`,
        );
      }
    }
  }
  return {
    config: args.config,
    ogImageRenderer: args.ogImageRenderer,
    entry: args.entry,
    feedPaths: new Set(args.feedPaths),
    hasError: args.hasError,
    hasNotfound: args.hasNotfound,
    hooks: args.entry.hooks ?? null,
    staticHeaderRules: args.staticHeaderRules,
    ...(args.stylesheets === undefined ? {} : { stylesheets: args.stylesheets }),
    pages: createRouter(args.pages.map((pattern) => ({ pattern, value: pattern }))),
  };
}

export function staticFileCandidates(pathname: string): [string, ...string[]] {
  if (pathname === "/") {
    return ["index.html"];
  }
  const rel = pathname.slice(1);
  return [rel, `${rel}.html`, `${rel}/index.html`];
}

function notFoundResponse(app: RuntimeApp, pathname?: string): Promise<Response> | Response {
  return notFoundPageResponse({
    config: app.config,
    hasNotfound: app.hasNotfound,
    loaderSrc: "/assets/client.js",
    ...(app.stylesheets === undefined ? {} : { stylesheets: app.stylesheets }),
    pathname,
    renderer: app.entry,
  });
}

export function createRuntimeHandler(
  app: RuntimeApp,
  resolveStatic: StaticResolver,
): (request: Request) => Promise<Response> {
  const feedPaths = app.feedPaths ?? new Set<string>();
  const dispatch = async (request: Request, pathname: string): Promise<Response> => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return notFoundResponse(app, pathname);
    }
    const og = await ogImageResponse({
      config: app.config,
      pages: app.pages,
      pathname,
      renderPage: async (match, pagePath, pageRequest) => {
        const rendered = await app.entry.renderRuntimeRoute(
          match.pattern,
          pagePath,
          match.params,
          pageRequest,
          app.config,
        );
        return rendered;
      },
      renderer: app.ogImageRenderer,
      request,
    });
    if (og !== null) {
      return og;
    }
    const split = app.config.i18n === undefined ? null : splitLocalePath(pathname, app.config.i18n);
    if (app.config.i18n !== undefined && split === null) {
      return notFoundResponse(app, pathname);
    }
    const pageMatch = app.pages.match(split?.path ?? pathname);
    if (pageMatch !== null) {
      const rendered = await app.entry.renderRuntimeRoute(
        pageMatch.pattern,
        pathname,
        pageMatch.params,
        request,
        app.config,
      );
      const response = await outcomeToResponse({
        config: app.config,
        hasNotfound: app.hasNotfound,
        loaderSrc: "/assets/client.js",
        ...(app.stylesheets === undefined ? {} : { stylesheets: app.stylesheets }),
        outcome: rendered,
        pathname,
        renderer: app.entry,
      });
      if (response !== null) {
        return response;
      }
    }
    return notFoundResponse(app, pathname);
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
      if (answered !== null && feedPaths.has(pathname)) {
        const headers = new Headers(answered.headers);
        headers.set("content-type", "application/rss+xml; charset=utf-8");
        answered = new Response(answered.body, {
          headers,
          status: answered.status,
          statusText: answered.statusText,
        });
      }
    }
    if (app.entry.middleware === null) {
      return answered ?? dispatch(request, pathname);
    }
    const run = async (): Promise<Response> => {
      if (answered !== null) {
        return answered;
      }
      const dispatched = await dispatch(request, pathname);
      return dispatched;
    };
    return applyMiddleware(app.entry.middleware, request, run);
  };
  const error = (request: Request): Promise<Response> | Response =>
    errorResponse({
      config: app.config,
      fallbackText: "internal error",
      hasError: app.hasError,
      loaderSrc: "/assets/client.js",
      ...(app.stylesheets === undefined ? {} : { stylesheets: app.stylesheets }),
      pathname: new URL(request.url).pathname,
      renderer: app.entry,
    });
  return async (request: Request): Promise<Response> => {
    const response = await withHooks({
      entry: app.entry,
      errorResponse: (): Promise<Response> | Response => error(request),
      hooks: app.hooks ?? null,
      produce,
      request,
    });
    return response;
  };
}
