import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { extname, join } from "node:path";
import type { DevContext } from "./dev.ts";

const MIME_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".md": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".webp": "image/webp",
  ".xml": "application/xml; charset=utf-8",
};

export function sendText(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(body);
}

async function readFileOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

async function serveFile(res: ServerResponse, dir: string, rel: string): Promise<boolean> {
  const target = join(dir, rel);
  const body = await readFileOrNull(target);
  if (body === null) {
    return false;
  }
  res.writeHead(200, {
    "content-type": MIME_TYPES[extname(target)] ?? "application/octet-stream",
  });
  res.end(body);
  return true;
}

async function serveGenerated(
  ctx: DevContext,
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  if (
    pathname.startsWith("/images/") &&
    (await serveFile(res, join(ctx.workDir, "images"), pathname.slice("/images/".length)))
  ) {
    return true;
  }
  if ("state" in ctx.status) {
    const feedXml = ctx.status.state.feeds.get(pathname);
    if (feedXml !== undefined) {
      res.writeHead(200, { "content-type": "application/rss+xml; charset=utf-8" });
      res.end(feedXml);
      return true;
    }
  }
  return false;
}

export async function serveAssets(
  ctx: DevContext,
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  if (!pathname.startsWith("/assets/")) {
    return false;
  }
  if (!(await serveFile(res, ctx.assetsDir, pathname.slice("/assets/".length)))) {
    sendText(res, 404, "not found");
  }
  return true;
}

export async function serveGeneratedAndPublic(
  ctx: DevContext,
  pathname: string,
  res: ServerResponse,
): Promise<boolean> {
  if (await serveGenerated(ctx, pathname, res)) {
    return true;
  }
  return serveFile(res, join(ctx.root, ctx.config.publicDir), pathname.slice(1));
}
