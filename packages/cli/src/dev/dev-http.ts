import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  applyQueuedSetCookies,
  beginRequestScope,
  flushAfter,
  notifyAfterError,
  responseSnapshot,
  scopedCtx,
  withScopeSpan,
} from "@kamski-js/core/internal";
import { textResponse } from "@kamski-js/frontend/internal";
import { applyMiddleware } from "@kamski-js/frontend/internal/dev";
import { toPosix } from "../build/shared.ts";
import type { DevContext, DevState } from "./dev-context.ts";
import { devErrorInfo, devErrorResponse } from "./dev-error.ts";
import { injectDevScripts, loaderSrc, sendResponse, toRequest } from "./dev-http-helpers.ts";
import { errorResponse } from "./dev-render.ts";
import { devAssetsResponse, devGeneratedAndPublicResponse, withHeaders } from "./dev-static.ts";
import { rewriteDevModuleImports } from "./dev-module-rewrite.ts";

type Send = (response: Response) => Promise<void>;

async function handleModuleFile(
  ctx: DevContext,
  req: IncomingMessage,
  pathname: string,
  send: Send,
): Promise<{ entryIsland: string | null; handled: boolean }> {
  const islandAsset =
    pathname.startsWith("/assets/islands/") && pathname.endsWith(".js")
      ? pathname.slice("/assets/islands/".length, -3)
      : null;
  const entryIsland =
    islandAsset === null ? null : join(ctx.workDir, "internal", `entry-island-${islandAsset}.tsx`);
  const moduleFile =
    pathname.startsWith("/@fs/") && pathname.includes("/.kamski/")
      ? `/${pathname.slice("/@fs/".length)}`
      : pathname.startsWith("/.kamski/")
        ? join(ctx.root, pathname)
        : pathname.startsWith("/assets/pages/") && pathname.endsWith(".js")
          ? join(
              ctx.workDir,
              "internal",
              "client-entries",
              `page-${pathname.slice("/assets/pages/".length, -3)}.ts`,
            )
          : islandAsset !== null && entryIsland !== null && !existsSync(entryIsland)
            ? join(ctx.workDir, "internal", "client-entries", `island-${islandAsset}.ts`)
            : null;
  if (
    moduleFile === null ||
    !existsSync(moduleFile) ||
    (req.method !== "GET" && req.method !== "HEAD")
  ) {
    return { entryIsland, handled: false };
  }
  const code = await readFile(moduleFile, "utf8");
  const rewritten = rewriteDevModuleImports({
    code: code
      .replaceAll(/^import type [^;]+;\n/gmu, "")
      .replaceAll(/^export type [^;]+;\n/gmu, ""),
    islandsDir: ctx.config.islandsDir,
    root: ctx.root,
  }).replaceAll(
    /(["'])((?:\/(?:home|Users|tmp|private|var)\/|[A-Za-z]:[\\/])[^"']+)\1/gu,
    (_m: string, q: string, spec: string) => `${q}/@fs/${toPosix(spec).replace(/^\//u, "")}${q}`,
  );
  const islandPrefix = `${toPosix(join(ctx.root, ctx.config.islandsDir))}/`;
  const finalCode = rewritten
    .replaceAll(`"${islandPrefix}`, `"/${ctx.config.islandsDir}/`)
    .replaceAll(`"/@fs/${islandPrefix.replace(/^\//u, "")}`, `"/${ctx.config.islandsDir}/`);
  const moduleResponse = await withHeaders(
    ctx,
    pathname,
    pathname.slice(1),
    new Response(finalCode, { headers: { "content-type": "text/javascript; charset=utf-8" } }),
  );
  await send(
    req.method === "HEAD"
      ? new Response(null, { headers: moduleResponse.headers, status: moduleResponse.status })
      : moduleResponse,
  );
  return { entryIsland, handled: true };
}

function isViteOwned(
  ctx: DevContext,
  req: IncomingMessage,
  pathname: string,
  entryIsland: string | null,
): boolean {
  const sourcePath = join(ctx.root, pathname);
  return (
    pathname.startsWith("/@vite/") ||
    pathname.startsWith("/@fs/") ||
    pathname.startsWith("/@id/") ||
    pathname.startsWith("/node_modules/") ||
    pathname.startsWith("/.kamski/") ||
    (entryIsland !== null && existsSync(entryIsland)) ||
    (/\.(?:tsx|ts|jsx|js|mts|mjs|css)(?:\?|$)/u.test(req.url as string) &&
      !/\/_[^/]+$/u.test(pathname) &&
      (existsSync(sourcePath) ||
        pathname.startsWith(`/${ctx.config.islandsDir}/`) ||
        pathname.startsWith(`/${ctx.config.routesDir}/`)) &&
      (pathname.startsWith(`/${ctx.config.routesDir}/`) ||
        pathname.startsWith(`/${ctx.config.islandsDir}/`) ||
        pathname.startsWith("/lib/") ||
        pathname.startsWith("/components/")))
  );
}

async function handleVite(
  ctx: DevContext,
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
  send: Send,
): Promise<boolean> {
  if (ctx.vite === null || (req.method !== "GET" && req.method !== "HEAD")) {
    return false;
  }
  const vite = ctx.vite as unknown as {
    middlewares(req: IncomingMessage, res: ServerResponse, next: () => void): void;
    transformRequest?(url: string): Promise<{ code: string } | null>;
  };
  if (vite.transformRequest !== undefined && !pathname.startsWith("/@vite/")) {
    let decoded = req.url as string;
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      decoded = req.url as string;
    }
    let transformed: { code: string } | null;
    try {
      transformed = await vite.transformRequest(decoded);
    } catch (error) {
      if (!existsSync(join(ctx.root, pathname))) {
        return false;
      }
      throw error;
    }
    if (transformed !== null) {
      await send(
        new Response(req.method === "HEAD" ? null : transformed.code, {
          headers: {
            "content-type": pathname.endsWith(".css")
              ? "text/css; charset=utf-8"
              : "text/javascript; charset=utf-8",
          },
        }),
      );
      return true;
    }
  }
  await new Promise<void>((resolvePromise) => {
    vite.middlewares(req, res, () => {
      resolvePromise();
    });
    res.on("finish", resolvePromise);
  });
  return res.headersSent || res.writableEnded;
}

async function handleBroken(
  ctx: DevContext,
  req: IncomingMessage,
  pathname: string,
  viteOwned: boolean,
  send: Send,
): Promise<void> {
  if (viteOwned && ctx.vite === null) {
    (ctx.vite as unknown as { middlewares(): void }).middlewares();
  }
  if (req.method === "GET" || req.method === "HEAD") {
    const asset = pathname.startsWith("/assets/")
      ? await devAssetsResponse(ctx, pathname, req.method)
      : await devGeneratedAndPublicResponse(ctx, pathname);
    if (asset !== null) {
      await send(asset);
      return;
    }
  }
  await send(
    devErrorResponse(
      {
        message: (ctx.status as { error: string }).error,
        pathname,
        title: "Build failed",
      },
      req.headers.accept,
    ),
  );
}

import { canonicalDevRedirect, produceResponse, type Recorded } from "./dev-http-state.ts";
async function handleState(
  ctx: DevContext,
  req: IncomingMessage,
  pathname: string,
  send: Send,
): Promise<void> {
  const { state } = ctx.status as { state: DevState };
  const request = await toRequest(req, ctx.config.trustedClientIpHeader);
  const scope = beginRequestScope(request, { transport: "page" });
  const snapshot = scope.snapshot;
  const { hooks } = state.module;
  const hasCallbacks =
    hooks !== null &&
    hooks !== undefined &&
    (hooks.onRequest !== undefined ||
      hooks.onResponse !== undefined ||
      hooks.onError !== undefined ||
      hooks.onAfterError !== undefined);
  let ctxValue: unknown;
  const finishError = async (error: unknown): Promise<Response> =>
    applyQueuedSetCookies(
      request,
      await errorResponse({
        accept: req.headers.accept ?? null,
        error,
        loaderSrc: loaderSrc(ctx),
        pathname,
        state,
      }),
    );
  if (hasCallbacks && state.module.getCtx !== undefined) {
    try {
      ctxValue = scopedCtx(await state.module.getCtx(), scope);
    } catch (error) {
      hooks.onError?.(error, snapshot, ctxValue);
      flushAfter(scope);
      await send(injectDevScripts(await finishError(error)));
      return;
    }
  }
  let backend: Response | null;
  try {
    backend = await state.module.executeBackend(request);
  } catch (error) {
    hooks?.onError?.(error, snapshot, ctxValue);
    flushAfter(scope);
    await send(injectDevScripts(await finishError(error)));
    return;
  }
  if (backend !== null) {
    await send(injectDevScripts(applyQueuedSetCookies(request, backend)));
    return;
  }
  const redirect = await canonicalDevRedirect(ctx, state, request, pathname);
  if (redirect !== null) {
    await send(applyQueuedSetCookies(request, redirect));
    return;
  }
  scope.transport = "page";
  hooks?.onRequest?.(snapshot, ctxValue);
  if (hooks?.onAfterError !== undefined) {
    scope.onAfterError = (error, info): void => {
      notifyAfterError(hooks, {
        ctx: ctxValue,
        error,
        info,
        snapshot,
      });
    };
  }
  const recorded: Recorded = { cookies: [], error: undefined, hasError: false };
  let response: Response;
  try {
    const produce = async (): Promise<Response> =>
      produceResponse(ctx, state, request, pathname, recorded);
    response =
      state.module.middleware === null
        ? await produce()
        : await withScopeSpan(scope, "http.middleware", {}, async () => {
            const produced = await applyMiddleware(
              state.module.middleware as NonNullable<typeof state.module.middleware>,
              request,
              produce,
            );
            return produced;
          });
  } catch (error) {
    hooks?.onError?.(error, snapshot, ctxValue);
    flushAfter(scope);
    const errored = await finishError(error);
    for (const cookie of recorded.cookies) {
      errored.headers.append("set-cookie", cookie);
    }
    await send(injectDevScripts(errored));
    return;
  }
  response = applyQueuedSetCookies(request, response);
  hooks?.onResponse?.(responseSnapshot(response, snapshot), snapshot, ctxValue);
  flushAfter(scope);
  await send(injectDevScripts(response));
}

export function createRequestHandler(
  ctx: DevContext,
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req, res) => {
    void (async (): Promise<void> => {
      const url = new URL(req.url as string, "http://localhost");
      const { pathname } = url;
      const send: Send = async (response) =>
        sendResponse(res, response, pathname, req.headers.accept);
      try {
        if (pathname === "/__kamski/reload") {
          if (req.method !== "GET") {
            await send(textResponse(404, "not found"));
            return;
          }
          res.writeHead(200, {
            "cache-control": "no-cache",
            connection: "keep-alive",
            "content-type": "text/event-stream",
          });
          res.write(": connected\n\n");
          ctx.clients.add(res);
          req.on("close", () => {
            ctx.clients.delete(res);
          });
          return;
        }
        const module = await handleModuleFile(ctx, req, pathname, send);
        if (module.handled) {
          return;
        }
        const viteOwned = isViteOwned(ctx, req, pathname, module.entryIsland);
        if (viteOwned && (await handleVite(ctx, req, res, pathname, send))) {
          return;
        }
        if (!("state" in ctx.status)) {
          await handleBroken(ctx, req, pathname, viteOwned, send);
          return;
        }
        await handleState(ctx, req, pathname, send);
      } catch (error) {
        if (res.headersSent) {
          res.end();
        } else {
          await send(
            devErrorResponse(devErrorInfo("Page error", error, pathname), req.headers.accept),
          );
        }
      }
    })();
  };
}
