import { access } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import type { TransformResult, ViteDevServer } from "vite-plus";
import type { DevContext, DevState } from "./dev-context.ts";
import {
  RELOAD_PATH,
  applyMiddleware,
  notFoundResponse,
  outcomeToResponse,
  pageResponse,
} from "./dev-render.ts";
import {
  applyQueuedSetCookies,
  hasHookCallbacks,
  notifyError,
  notifyRequest,
  notifyResponse,
  requestSnapshot,
} from "@kamski-js/backend";
import { sendFetchResponse, toFetchRequest } from "@kamski-js/backend/node";
import { textResponse } from "../routing/page-response.ts";
import { devAssetsResponse, devGeneratedAndPublicResponse, sendText } from "./dev-static.ts";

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

async function serveIslandModule(
  ctx: DevContext,
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  const vite = ctx.vite as ViteDevServer,
    name = pathname.slice("/assets/islands/".length, -".js".length),
    entry = join(ctx.workDir, `entry-island-${name}.tsx`);
  try {
    await access(entry);
    const transformed = await vite.transformRequest(`/@fs/${entry}`);
    res.writeHead(200, { "content-type": "text/javascript; charset=utf-8" });
    res.end((transformed as TransformResult).code);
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
    return notFoundResponse(state, loaderSrc);
  };
  const response = await applyMiddleware(state, request, run);
  return response;
}

async function produceWithHooks(args: {
  state: DevState;
  request: Request;
  produce(): Promise<Response>;
}): Promise<Response> {
  const { state, request } = args,
    { hooks } = state.module,
    snapshot = hooks === null || !hasHookCallbacks(hooks) ? null : requestSnapshot(request);
  let hookCtx: unknown = null;
  try {
    if (snapshot !== null) {
      hookCtx = await state.module.getCtx?.();
    }
    if (hooks !== null && snapshot !== null) {
      notifyRequest(hooks, { ctx: hookCtx, snapshot });
    }
    const response = await args.produce();
    if (hooks !== null && snapshot !== null) {
      notifyResponse(hooks, { ctx: hookCtx, response, snapshot });
    }
    return response;
  } catch (error) {
    if (hooks !== null && snapshot !== null) {
      notifyError(hooks, { ctx: hookCtx, error, snapshot });
    }
    throw error;
  }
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
  const loaderSrc = `/@fs/${join(ctx.workDir, "entry-client.tsx")}`;
  const request = await toFetchRequest(req);
  holder.request = request;
  const backendResponse = await state.module.executeBackend(request);
  if (backendResponse !== null) {
    await sendFetchResponse(req, res, applyQueuedSetCookies(request, backendResponse));
    return;
  }
  const produceResponse = async (): Promise<Response> => {
    const asset = await devAssetsResponse(ctx, pathname);
    if (asset !== null) {
      return asset;
    }
    if (request.method === "GET" || request.method === "HEAD") {
      const generatedOrPublic = await devGeneratedAndPublicResponse(ctx, pathname);
      if (generatedOrPublic !== null) {
        return generatedOrPublic;
      }
    }
    const pageMatch = state.pages.match(pathname);
    if (pageMatch !== null && (request.method === "GET" || request.method === "HEAD")) {
      const response = await handlePage({
        loaderSrc,
        params: pageMatch.params,
        pathname,
        pattern: pageMatch.pattern,
        request,
        state,
      });
      return response;
    }
    const runNotFound = async (): Promise<Response> => {
      const response = await notFoundResponse(state, loaderSrc);
      return response;
    };
    const response = await applyMiddleware(state, request, runNotFound);
    return response;
  };
  const response = await produceWithHooks({ produce: produceResponse, request, state });
  await sendFetchResponse(req, res, applyQueuedSetCookies(request, response));
}

async function handleRequest(args: {
  ctx: DevContext;
  holder: RequestHolder;
  req: IncomingMessage;
  res: ServerResponse;
}): Promise<void> {
  const { ctx, holder, req, res } = args;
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
  if (
    (pathname.startsWith("/@") ||
      pathname.startsWith("/node_modules/") ||
      pathname.startsWith("/.kamski/") ||
      pathname.startsWith(`/${ctx.config.islandsDir}/`)) &&
    (await delegateToVite(ctx, req, res))
  ) {
    return;
  }
  if (
    pathname.startsWith("/assets/islands/") &&
    pathname.endsWith(".js") &&
    (await serveIslandModule(ctx, pathname, res))
  ) {
    return;
  }
  if ("state" in ctx.status) {
    await handleBuiltRequest({ ctx, holder, pathname, req, res, state: ctx.status.state });
    return;
  }
  const asset = await devAssetsResponse(ctx, pathname);
  if (asset !== null) {
    await sendFetchResponse(req, res, asset);
    return;
  }
  const generatedOrPublic = await devGeneratedAndPublicResponse(ctx, pathname);
  if (generatedOrPublic !== null) {
    await sendFetchResponse(req, res, generatedOrPublic);
    return;
  }
  sendText(res, 500, `kamski dev: build failed: ${ctx.status.error}`);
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
  let response: Response | null = null;
  if (state?.hasError === true) {
    try {
      const rendered = await state.module.renderRoute("/500", "/500", {}, state.config);
      if ("page" in rendered) {
        response = pageResponse({
          loaderSrc: "/assets/client.js",
          rendered,
          state,
          status: 500,
        });
      }
    } catch {
      response = null;
    }
  }
  response ??= textResponse(500, error instanceof Error ? error.message : String(error));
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
