import type { ServerResponse } from "node:http";
import { extname, join } from "node:path";
import type { DevContext } from "./dev-context.ts";
import { textResponse } from "../routing/page-response.ts";
import { staticFileCandidates } from "../routing/runtime.ts";
import { MIME_TYPES, readFileOrNull } from "../server/static-files.ts";

export function sendText(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(body);
}

async function fileResponse(dir: string, rel: string): Promise<Response | null> {
  const target = join(dir, rel),
    body = await readFileOrNull(target);
  if (body === null) {
    return null;
  }
  return new Response(new Uint8Array(body), {
    headers: { "content-type": MIME_TYPES[extname(target)] ?? "application/octet-stream" },
    status: 200,
  });
}

async function generatedResponse(ctx: DevContext, pathname: string): Promise<Response | null> {
  if (pathname.startsWith("/images/")) {
    const image = await fileResponse(
      join(ctx.workDir, "images"),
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
        headers: { "content-type": "application/rss+xml; charset=utf-8" },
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
  const generated = await generatedResponse(ctx, pathname);
  if (generated !== null) {
    return generated;
  }
  const attempts = await Promise.all(
    staticFileCandidates(pathname).map(async (candidate) => {
      const response = await fileResponse(join(ctx.root, ctx.config.publicDir), candidate);
      return response;
    }),
  );
  return attempts.find((response) => response !== null) ?? null;
}
