import { access } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import type { TransformResult, ViteDevServer } from "vite";
import type { DevContext, DevState } from "./dev-context.ts";
import { rewriteDevModuleImports } from "./dev-module-rewrite.ts";
import { fsUrl } from "../build/posix-path.ts";
import {
  RELOAD_PATH,
  applyMiddleware,
  errorResponse,
  notFoundResponse,
  outcomeToResponse,
} from "./dev-render.ts";
import { applyQueuedSetCookies } from "@kamski-js/backend/internal";
import { sendFetchResponse, toFetchRequest } from "@kamski-js/core/node";
import { applyStaticHeaders, withHooks } from "@kamski-js/frontend/internal/dev";
import { splitLocalePath } from "@kamski-js/i18n";

import { devErrorInfo, devErrorResponse } from "./dev-error.ts";
import {
  devAssetsResponse,
  devGeneratedAndPublicResponse,
  devHeaderRules,
  sendText,
} from "./dev-static.ts";

function devLoaderSrc(ctx: DevContext): string {
  return fsUrl(join(ctx.workDir, "internal", "entry-client.tsx"));
}

async function delegateToVite(
  ctx: DevContext,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const vite = ctx.vite as ViteDevServer;
  const wasHandled = await new Promise<boolean>((resolvePromise) => {
    let settled = false;
    const done = (handled: boolean): void => {
      if (!settled) {
        settled = true;
        resolvePromise(handled);
      }
    };
    res.on("finish", () => {
      done(true);
    });
    vite.middlewares(req, res, () => {
      done(false);
    });
  });
  return wasHandled;
}

async function serveEntryModule(args: {
  ctx: DevContext;
  pathname: string;
  res: ServerResponse;
  kind: "island" | "page";
}): Promise<boolean> {
  const { ctx, kind, pathname, res } = args;
  const vite = ctx.vite as ViteDevServer,
    prefix = kind === "island" ? "/assets/islands/" : "/assets/pages/",
    name = pathname.slice(prefix.length, -".js".length),
    entry = join(ctx.workDir, "internal", `entry-${kind}-${name}.tsx`);
  try {
    await access(entry);
    const transformed = await vite.transformRequest(fsUrl(entry)),
      code = rewriteDevModuleImports({
        code: (transformed as TransformResult).code,
        islandsDir: ctx.config.islandsDir,
        root: ctx.root,
      }),
      response = applyStaticHeaders({
        assetPath: pathname.slice(1),
        cacheAssets: false,
        csp: undefined,
        pathname,
        response: new Response(code, {
          headers: { "content-type": "text/javascript; charset=utf-8" },
          status: 200,
        }),
        rules: await devHeaderRules(ctx),
      });
    res.writeHead(200, Object.fromEntries(response.headers));
    res.end(await response.text());
    return true;
  } catch {
    return false;
  }
}

async function handlePage(args: {
  state: DevState;
  pattern: string;
  params: Record<string, string>;
  pathname: string;
  request: Request;
  loaderSrc: string;
}): Promise<Response> {
  const { state, pathname, request, loaderSrc } = args;
  const run = async (): Promise<Response> => {
    const rendered = await outcomeToResponse({
      loaderSrc,
      outcome: await state.module.renderRoute(args.pattern, pathname, args.params, state.config),
      pathname,
      state,
    });
    if (rendered !== null) {
      return rendered;
    }
    const runtimeRendered = await outcomeToResponse({
      loaderSrc,
      outcome: await state.module.renderRuntimeRoute(
        args.pattern,
        pathname,
        args.params,
        request,
        state.config,
      ),
      state,
    });
    if (runtimeRendered !== null) {
      return runtimeRendered;
    }
    return notFoundResponse(state, loaderSrc, pathname);
  };
  const response = await run();
  return response;
}

interface RequestHolder {
  request: Request | undefined;
}

async function handleBuiltRequest(options: {
  ctx: DevContext;
  holder: RequestHolder;
  pathname: string;
  req: IncomingMessage;
  res: ServerResponse;
  state: DevState;
}): Promise<void> {
  const { ctx, holder, pathname, req, res, state } = options;
  const loaderSrc = devLoaderSrc(ctx);
  const request = await toFetchRequest(req);
  holder.request = request;
  const produceResponse = async (incoming: Request): Promise<Response> => {
    let answered = await devAssetsResponse(ctx, pathname, incoming.method);
    if (answered === null && (incoming.method === "GET" || incoming.method === "HEAD")) {
      answered = await devGeneratedAndPublicResponse(ctx, pathname);
    }
    const run = async (): Promise<Response> => {
      if (answered !== null) {
        return answered;
      }
      const split =
        state.config.i18n === undefined ? null : splitLocalePath(pathname, state.config.i18n);
      const pageMatch =
        state.config.i18n !== undefined && split === null
          ? null
          : state.pages.match(split?.path ?? pathname);
      if (pageMatch !== null && (incoming.method === "GET" || incoming.method === "HEAD")) {
        const response = await handlePage({
          loaderSrc,
          params: pageMatch.params,
          pathname,
          pattern: pageMatch.pattern,
          request: incoming,
          state,
        });
        return response;
      }
      const response = await notFoundResponse(state, loaderSrc, pathname);
      return response;
    };
    const response = await applyMiddleware(state, incoming, run);
    return response;
  };
  const response = await withHooks({
    entry: state.module,
    errorResponse: async (error) => {
      const answered = await errorResponse({
        accept: request.headers.get("accept"),
        error,
        loaderSrc,
        pathname,
        state,
      });
      return answered;
    },
    hooks: state.module.hooks,
    produce: produceResponse,
    request,
  });
  await sendFetchResponse(req, res, response);
}

function isVitePath(ctx: DevContext, pathname: string): boolean {
  return (
    pathname.startsWith("/@") ||
    pathname.startsWith("/node_modules/") ||
    pathname.startsWith("/.kamski/") ||
    pathname.startsWith(`/${ctx.config.islandsDir}/`)
  );
}

function isDevModulePath(ctx: DevContext, pathname: string, search: string): boolean {
  if (pathname.startsWith("/node_modules/") || pathname === "/@vite/client") {
    return false;
  }
  if (!isVitePath(ctx, pathname) && !/(?:^|[?&])t=/u.test(search)) {
    return false;
  }
  return (
    pathname.startsWith("/@id/") ||
    /\.(?:ts|tsx|js|jsx|mts|mjs|cjs|css|scss|sass|less|json)$/u.test(pathname)
  );
}

function decodePathname(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

async function serveViteModule(args: {
  ctx: DevContext;
  pathname: string;
  req: IncomingMessage;
  res: ServerResponse;
  search: string;
}): Promise<boolean> {
  const { ctx, pathname, req, res, search } = args;
  const vite = ctx.vite as ViteDevServer;
  const decodedPathname = decodePathname(pathname);
  try {
    const transformed = await vite.transformRequest(`${decodedPathname}${search}`);
    if (transformed === null) {
      return false;
    }
    const code = rewriteDevModuleImports({
        code: transformed.code,
        islandsDir: ctx.config.islandsDir,
        root: ctx.root,
      }),
      directCss = search.includes("direct") && /\.(?:css|scss|sass|less)$/u.test(pathname);
    res.writeHead(200, {
      "cache-control": "no-cache",
      "content-length": Buffer.byteLength(code),
      "content-type": directCss ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8",
    });
    res.end(req.method === "HEAD" ? undefined : code);
    return true;
  } catch {
    return false;
  }
}

function isLoopbackHost(host: string | undefined): boolean {
  return /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/u.test((host ?? "").toLowerCase());
}

async function handleViteRequest(args: {
  ctx: DevContext;
  pathname: string;
  req: IncomingMessage;
  res: ServerResponse;
  search: string;
}): Promise<boolean> {
  const { ctx, pathname, req, res, search } = args;
  if (
    isDevModulePath(ctx, pathname, search) &&
    (req.method === "GET" || req.method === "HEAD") &&
    (await serveViteModule({ ctx, pathname, req, res, search }))
  ) {
    return true;
  }
  if (isVitePath(ctx, pathname) && (await delegateToVite(ctx, req, res))) {
    return true;
  }
  if (
    (pathname.startsWith("/assets/islands/") || pathname.startsWith("/assets/pages/")) &&
    pathname.endsWith(".js") &&
    (req.method === "GET" || req.method === "HEAD") &&
    (await serveEntryModule({
      ctx,
      kind: pathname.startsWith("/assets/islands/") ? "island" : "page",
      pathname,
      res,
    }))
  ) {
    return true;
  }
  return false;
}

async function handleRequest(args: {
  ctx: DevContext;
  holder: RequestHolder;
  req: IncomingMessage;
  res: ServerResponse;
}): Promise<void> {
  const { ctx, holder, req, res } = args;
  if (!isLoopbackHost(req.headers.host)) {
    sendText(res, 403, "forbidden host");
    return;
  }
  const url = new URL(req.url as string, "http://localhost");
  let { pathname } = url;
  if (pathname.length > 1 && pathname.endsWith("/")) {
    pathname = pathname.slice(0, -1);
  }
  if (pathname === RELOAD_PATH) {
    if (req.method !== "GET") {
      sendText(res, 404, "not found");
      return;
    }
    res.writeHead(200, { "cache-control": "no-cache", "content-type": "text/event-stream" });
    res.write(": connected\n\n");
    ctx.clients.add(res);
    req.on("close", () => {
      ctx.clients.delete(res);
    });
    return;
  }
  if (await handleViteRequest({ ctx, pathname, req, res, search: url.search })) {
    return;
  }
  if ("state" in ctx.status) {
    await handleBuiltRequest({ ctx, holder, pathname, req, res, state: ctx.status.state });
    return;
  }
  const asset = await devAssetsResponse(ctx, pathname, req.method as string);
  if (asset !== null) {
    await sendFetchResponse(req, res, asset);
    return;
  }
  const generatedOrPublic =
    req.method === "GET" || req.method === "HEAD"
      ? await devGeneratedAndPublicResponse(ctx, pathname)
      : null;
  if (generatedOrPublic !== null) {
    await sendFetchResponse(req, res, generatedOrPublic);
    return;
  }
  await sendFetchResponse(
    req,
    res,
    devErrorResponse(
      {
        message: ctx.status.error,
        pathname,
        stack: ctx.status.stack,
        title: "Build failed",
      },
      req.headers.accept,
    ),
  );
}

async function sendError(args: {
  ctx: DevContext;
  holder: RequestHolder;
  req: IncomingMessage;
  res: ServerResponse;
  error: unknown;
}): Promise<void> {
  const { ctx, holder, req, res, error } = args;
  if (res.headersSent) {
    res.end();
    return;
  }
  const state = "state" in ctx.status ? ctx.status.state : null;
  let response =
    state === null
      ? devErrorResponse(devErrorInfo("Dev server error", error), req.headers.accept)
      : await errorResponse({
          accept: req.headers.accept,
          error,
          loaderSrc: devLoaderSrc(ctx),
          state,
        });
  if (holder.request !== undefined) {
    response = applyQueuedSetCookies(holder.request, response);
  }
  await sendFetchResponse(req, res, response);
}

export function createRequestHandler(ctx: DevContext) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const holder: RequestHolder = { request: undefined };
    handleRequest({ ctx, holder, req, res }).catch(async (error: unknown) => {
      await sendError({ ctx, error, holder, req, res });
    });
  };
}
