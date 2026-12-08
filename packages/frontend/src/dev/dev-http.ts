import { access } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { join } from "node:path";
import type { TransformResult, ViteDevServer } from "vite-plus";
import type { DevContext, DevState } from "./dev.ts";
import {
  RELOAD_PATH,
  applyMiddleware,
  notFoundResponse,
  outcomeToResponse,
  sendPage,
} from "./dev-render.ts";
import { sendFetchResponse, toFetchRequest } from "@kamski-js/backend/node";
import { sendText, serveAssets, serveGeneratedAndPublic } from "./dev-static.ts";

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
  req: IncomingMessage;
  res: ServerResponse;
  loaderSrc: string;
}): Promise<void> {
  const { state, pathname, request, res, loaderSrc } = args;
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
  await sendFetchResponse(args.req, res, await applyMiddleware(state, request, run));
}

async function handleBuiltRequest(options: {
  ctx: DevContext;
  pathname: string;
  req: IncomingMessage;
  res: ServerResponse;
  state: DevState;
}): Promise<void> {
  const { ctx, pathname, req, res, state } = options;
  const loaderSrc = `/@fs/${join(ctx.workDir, "entry-client.tsx")}`;
  const request = await toFetchRequest(req);
  const backendResponse = await state.module.executeBackend(request);
  if (backendResponse !== null) {
    await sendFetchResponse(req, res, backendResponse);
    return;
  }
  if (await serveAssets(ctx, pathname, res)) {
    return;
  }
  if (
    (request.method === "GET" || request.method === "HEAD") &&
    (await serveGeneratedAndPublic(ctx, pathname, res))
  ) {
    return;
  }
  const pageMatch = state.pages.match(pathname);
  if (pageMatch !== null && (request.method === "GET" || request.method === "HEAD")) {
    await handlePage({
      loaderSrc,
      params: pageMatch.params,
      pathname,
      pattern: pageMatch.pattern,
      req,
      request,
      res,
      state,
    });
    return;
  }
  const runNotFound = async (): Promise<Response> => {
    const response = await notFoundResponse(state, loaderSrc);
    return response;
  };
  await sendFetchResponse(req, res, await applyMiddleware(state, request, runNotFound));
}

async function handleRequest(
  ctx: DevContext,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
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
    await handleBuiltRequest({ ctx, pathname, req, res, state: ctx.status.state });
    return;
  }
  if (await serveAssets(ctx, pathname, res)) {
    return;
  }
  if (await serveGeneratedAndPublic(ctx, pathname, res)) {
    return;
  }
  sendText(res, 500, `kamski dev: build failed: ${ctx.status.error}`);
}

async function sendError(ctx: DevContext, res: ServerResponse, error: unknown): Promise<void> {
  const state = "state" in ctx.status ? ctx.status.state : null;
  let sent = false;
  if (state?.hasError === true) {
    try {
      const rendered = await state.module.renderRoute("/500", "/500", {}, state.config);
      if ("page" in rendered) {
        sendPage({ loaderSrc: "/assets/client.js", res, state, rendered, status: 500 });
        sent = true;
      }
    } catch {
      sent = false;
    }
  }
  if (!sent) {
    sendText(res, 500, error instanceof Error ? error.message : String(error));
  }
}

export function createRequestHandler(ctx: DevContext) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    handleRequest(ctx, req, res).catch(async (error: unknown) => {
      await sendError(ctx, res, error);
    });
  };
}
