import type { ServerResponse } from "node:http";
import { extname, join } from "node:path";
import type { DevContext } from "./dev.ts";
import { MIME_TYPES, readFileOrNull } from "../server/static-files.ts";

export function sendText(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(body);
}

export function textResponse(status: number, body: string): Response {
  return new Response(body, {
    headers: { "content-type": "text/plain; charset=utf-8" },
    status,
  });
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
): Promise<Response | null> {
  if (!pathname.startsWith("/assets/")) {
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
  return fileResponse(join(ctx.root, ctx.config.publicDir), pathname.slice(1));
}
