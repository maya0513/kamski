import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { join } from "node:path";
import {
  parseHeadersFile,
  staticContentSecurityPolicy,
  textResponse,
  type StaticHeaderRule,
} from "@kamski-js/frontend/internal";
import {
  applyStaticHeaders,
  mimeTypeFor,
  staticFileCandidates,
} from "@kamski-js/frontend/internal/dev";
import type { DevContext } from "./dev-context.ts";

export function sendText(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, {
    "cache-control": "private, no-store",
    "content-type": "text/plain; charset=utf-8",
    "referrer-policy": "same-origin",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

async function userRules(ctx: DevContext): Promise<StaticHeaderRule[]> {
  try {
    const source = await readFile(join(ctx.root, ctx.config.publicDir, "_headers"), "utf8");
    return parseHeadersFile(source);
  } catch {
    return [];
  }
}

export async function withHeaders(
  ctx: DevContext,
  pathname: string,
  assetPath: string,
  response: Response,
): Promise<Response> {
  return applyStaticHeaders({
    assetPath,
    cacheAssets: false,
    csp: staticContentSecurityPolicy(ctx.config.csp),
    pathname,
    response,
    rules: await userRules(ctx),
  });
}

async function fileResponse(
  ctx: DevContext,
  pathname: string,
  file: string,
  assetPath: string,
): Promise<Response | null> {
  try {
    const body = await readFile(file);
    return await withHeaders(
      ctx,
      pathname,
      assetPath,
      new Response(body, { headers: { "content-type": mimeTypeFor(assetPath) } }),
    );
  } catch {
    return null;
  }
}

export async function devAssetsResponse(
  ctx: DevContext,
  pathname: string,
  method: string,
): Promise<Response | null> {
  if (!pathname.startsWith("/assets/") || (method !== "GET" && method !== "HEAD")) {
    return null;
  }
  const rel = pathname.slice("/assets/".length);
  if (rel === "" || rel.includes("..")) {
    return textResponse(404, "not found");
  }
  const response = await fileResponse(ctx, pathname, join(ctx.assetsDir, rel), pathname.slice(1));
  return response ?? textResponse(404, "not found");
}

export async function devGeneratedAndPublicResponse(
  ctx: DevContext,
  pathname: string,
): Promise<Response | null> {
  if (pathname === "/_headers" || pathname === "/_redirects") {
    return null;
  }
  const state = "state" in ctx.status ? ctx.status.state : null;
  const feed = state?.feeds.get(pathname);
  if (feed !== undefined) {
    return withHeaders(
      ctx,
      pathname,
      pathname.slice(1),
      new Response(feed, {
        headers: { "content-type": "application/rss+xml; charset=utf-8" },
      }),
    );
  }
  const plugin = state?.pluginOutputs?.get(pathname);
  if (plugin !== undefined) {
    return withHeaders(
      ctx,
      pathname,
      pathname.slice(1),
      new Response(plugin, { headers: { "content-type": mimeTypeFor(pathname) } }),
    );
  }
  if (pathname.startsWith("/images/")) {
    const rel = pathname.slice("/images/".length);
    const generated = await fileResponse(
      ctx,
      pathname,
      join(ctx.workDir, "internal", "images", rel),
      `images/${rel}`,
    );
    if (generated !== null) {
      return generated;
    }
  }
  if (pathname === "/openapi.json" || pathname.endsWith("/openapi.json")) {
    const document = state?.module.openApiDocument;
    if (document !== null && document !== undefined) {
      return withHeaders(
        ctx,
        pathname,
        pathname.slice(1),
        new Response(`${JSON.stringify(document, null, 2)}\n`, {
          headers: { "content-type": "application/json; charset=utf-8" },
        }),
      );
    }
  }
  if (
    ctx.config.pwa !== undefined &&
    ["/manifest.webmanifest", "/sw.js", "/kamski-sw-register.js"].includes(pathname)
  ) {
    const { devServiceWorkerSource, pwaManifestSource, serviceWorkerRegisterSource } =
      await import("@kamski-js/frontend/internal/build");
    const body =
      pathname === "/manifest.webmanifest"
        ? pwaManifestSource(ctx.config.pwa, ctx.config.lang)
        : pathname === "/sw.js"
          ? devServiceWorkerSource()
          : serviceWorkerRegisterSource();
    return withHeaders(
      ctx,
      pathname,
      pathname.slice(1),
      new Response(body, { headers: { "content-type": mimeTypeFor(pathname) } }),
    );
  }
  if (pathname === "/sitemap.xml" && ctx.config.site !== undefined && state !== null) {
    const { renderSitemapXml, sitemapPlan } = await import("../build/sitemap.ts");
    const plan = sitemapPlan({
      declarations: state.module.pageDeclarations,
      i18n: undefined,
      routes: [],
    });
    return withHeaders(
      ctx,
      pathname,
      "sitemap.xml",
      new Response(renderSitemapXml(ctx.config.site, plan.paths), {
        headers: { "content-type": "application/xml; charset=utf-8" },
      }),
    );
  }
  for (const candidate of staticFileCandidates(pathname)) {
    if (candidate === "_headers" || candidate === "_redirects") {
      continue;
    }
    const response = await fileResponse(
      ctx,
      pathname,
      join(ctx.root, ctx.config.publicDir, candidate),
      candidate,
    );
    if (response !== null) {
      return response;
    }
  }
  return null;
}
