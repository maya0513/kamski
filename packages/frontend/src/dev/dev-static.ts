import type { ServerResponse } from "node:http";
import { extname, join } from "node:path";
import type { DevContext } from "./dev-context.ts";
import { textResponse } from "../routing/page-response.ts";
import { staticFileCandidates } from "../routing/runtime.ts";
import { staticContentSecurityPolicy } from "../routing/csp.ts";
import { staticHeaders, textHeaders } from "../routing/security-headers.ts";
import { MIME_TYPES, readFileOrNull } from "../server/static-files.ts";

export function sendText(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, textHeaders());
  res.end(body);
}

async function fileResponse(dir: string, rel: string, csp?: string): Promise<Response | null> {
  const target = join(dir, rel),
    body = await readFileOrNull(target);
  if (body === null) {
    return null;
  }
  const contentType = MIME_TYPES[extname(target)] ?? "application/octet-stream";
  return new Response(new Uint8Array(body), {
    headers: staticHeaders(contentType, csp),
    status: 200,
  });
}

async function generatedResponse(ctx: DevContext, pathname: string): Promise<Response | null> {
  if (pathname.startsWith("/images/")) {
    const image = await fileResponse(
      join(ctx.workDir, "internal", "images"),
      pathname.slice("/images/".length),
    );
    if (image !== null) {
      return image;
    }
  }
  if ("state" in ctx.status) {
    const feedXml = ctx.status.state.feeds.get(pathname);
    if (feedXml !== undefined) {
      return new Response(feedXml, {
        headers: staticHeaders("application/rss+xml; charset=utf-8"),
        status: 200,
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
  const asset = await fileResponse(ctx.assetsDir, pathname.slice("/assets/".length));
  return asset ?? textResponse(404, "not found");
}

export async function devGeneratedAndPublicResponse(
  ctx: DevContext,
  pathname: string,
): Promise<Response | null> {
  if (pathname === "/_headers" || pathname === "/_redirects") {
    return null;
  }
  const generated = await generatedResponse(ctx, pathname);
  if (generated !== null) {
    return generated;
  }
  const publicDir = join(ctx.root, ctx.config.publicDir),
    csp = staticContentSecurityPolicy(ctx.config.csp, true),
    [firstCandidate, ...rest] = staticFileCandidates(pathname),
    first = await fileResponse(publicDir, firstCandidate, csp);
  if (first !== null || rest.length === 0) {
    return first;
  }
  const attempts = await Promise.all(
    rest.map(async (candidate) => {
      const response = await fileResponse(publicDir, candidate, csp);
      return response;
    }),
  );
  return attempts.find((response) => response !== null) ?? null;
}
