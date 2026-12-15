import type { ServerResponse } from "node:http";
import { extname, join } from "node:path";
import type { DevContext } from "./dev-context.ts";
import {
  MIME_TYPES,
  applyStaticHeaders,
  readFileOrNull,
  staticFileCandidates,
  textHeaders,
  textResponse,
} from "@kamski-js/frontend/internal/dev";
import {
  devServiceWorkerSource,
  parseHeadersFile,
  pwaManifestSource,
  serviceWorkerRegisterSource,
  staticContentSecurityPolicy,
  type StaticHeaderRule,
} from "@kamski-js/frontend/internal/build";

export function sendText(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, textHeaders());
  res.end(body);
}

export async function devHeaderRules(ctx: DevContext): Promise<StaticHeaderRule[]> {
  const source = await readFileOrNull(join(ctx.root, ctx.config.publicDir, "_headers"));
  return source === null ? [] : parseHeadersFile(source.toString("utf8"));
}

interface DevStaticArgs {
  assetPath: string;
  csp?: string | undefined;
  pathname: string;
  rules: readonly StaticHeaderRule[];
}

async function fileResponse(
  dir: string,
  rel: string,
  args: DevStaticArgs,
): Promise<Response | null> {
  const target = join(dir, rel),
    body = await readFileOrNull(target);
  if (body === null) {
    return null;
  }
  const contentType = MIME_TYPES[extname(target)] ?? "application/octet-stream";
  return applyStaticHeaders({
    assetPath: args.assetPath,
    cacheAssets: false,
    csp: args.csp,
    pathname: args.pathname,
    response: new Response(new Uint8Array(body), {
      headers: { "content-type": contentType },
      status: 200,
    }),
    rules: args.rules,
  });
}

async function generatedResponse(
  ctx: DevContext,
  pathname: string,
  rules: readonly StaticHeaderRule[],
): Promise<Response | null> {
  if (pathname.startsWith("/images/")) {
    const image = await fileResponse(
      join(ctx.workDir, "internal", "images"),
      pathname.slice("/images/".length),
      { assetPath: pathname.slice(1), pathname, rules },
    );
    if (image !== null) {
      return image;
    }
  }
  if (ctx.config.pwa !== undefined && pathname === "/manifest.webmanifest") {
    return new Response(pwaManifestSource(ctx.config.pwa, ctx.config.lang), {
      headers: { "content-type": "application/manifest+json; charset=utf-8" },
    });
  }
  if (ctx.config.pwa !== undefined && pathname === "/kamski-sw-register.js") {
    return new Response(serviceWorkerRegisterSource(), {
      headers: { "content-type": "text/javascript; charset=utf-8" },
    });
  }
  if (ctx.config.pwa !== undefined && pathname === "/sw.js") {
    return new Response(devServiceWorkerSource(), {
      headers: { "cache-control": "no-cache", "content-type": "text/javascript; charset=utf-8" },
    });
  }
  if ("state" in ctx.status) {
    const pluginOutput = ctx.status.state.pluginOutputs?.get(pathname);
    if (pluginOutput !== undefined) {
      return applyStaticHeaders({
        assetPath: pathname.slice(1),
        cacheAssets: false,
        csp: undefined,
        pathname,
        response: new Response(pluginOutput, {
          headers: {
            "content-type": MIME_TYPES[extname(pathname)] ?? "application/octet-stream",
          },
          status: 200,
        }),
        rules,
      });
    }
    const feedXml = ctx.status.state.feeds.get(pathname);
    if (feedXml !== undefined) {
      return applyStaticHeaders({
        assetPath: pathname.slice(1),
        cacheAssets: false,
        csp: undefined,
        pathname,
        response: new Response(feedXml, {
          headers: { "content-type": "application/rss+xml; charset=utf-8" },
          status: 200,
        }),
        rules,
      });
    }
  }
  return null;
}

export async function devAssetsResponse(
  ctx: DevContext,
  pathname: string,
  method: string,
): Promise<Response | null> {
  if (!pathname.startsWith("/assets/") || (method !== "GET" && method !== "HEAD")) {
    return null;
  }
  const rules = await devHeaderRules(ctx),
    asset = await fileResponse(ctx.assetsDir, pathname.slice("/assets/".length), {
      assetPath: pathname.slice(1),
      csp: staticContentSecurityPolicy(ctx.config.csp, true),
      pathname,
      rules,
    });
  return asset ?? textResponse(404, "not found");
}

export async function devGeneratedAndPublicResponse(
  ctx: DevContext,
  pathname: string,
): Promise<Response | null> {
  if (pathname === "/_headers" || pathname === "/_redirects") {
    return null;
  }
  const rules = await devHeaderRules(ctx),
    generated = await generatedResponse(ctx, pathname, rules);
  if (generated !== null) {
    return generated;
  }
  const publicDir = join(ctx.root, ctx.config.publicDir),
    csp = staticContentSecurityPolicy(ctx.config.csp, true),
    [firstCandidate, ...rest] = staticFileCandidates(pathname),
    first = await fileResponse(publicDir, firstCandidate, {
      assetPath: firstCandidate,
      csp,
      pathname,
      rules,
    });
  if (first !== null || rest.length === 0) {
    return first;
  }
  const attempts = await Promise.all(
    rest.map(async (candidate) => {
      const response = await fileResponse(publicDir, candidate, {
        assetPath: candidate,
        csp,
        pathname,
        rules,
      });
      return response;
    }),
  );
  return attempts.find((response) => response !== null) ?? null;
}
