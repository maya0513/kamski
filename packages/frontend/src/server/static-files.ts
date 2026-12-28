import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { applyStaticHeaders, type StaticHeaderRule } from "../routing/security-headers.ts";
import { createStaticHitCache, type AssetHit } from "./static-cache.ts";

export const MIME_TYPES: Record<string, string> = {
  ".aac": "audio/aac",
  ".atom": "application/atom+xml; charset=utf-8",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".css": "text/css; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".cur": "image/x-icon",
  ".flac": "audio/flac",
  ".gif": "image/gif",
  ".gz": "application/gzip",
  ".htm": "text/html; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".md": "text/plain; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".mov": "video/quicktime",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".ogg": "audio/ogg",
  ".opus": "audio/opus",
  ".otf": "font/otf",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".rss": "application/rss+xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".tar": "application/x-tar",
  ".tif": "image/tiff",
  ".tiff": "image/tiff",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".wav": "audio/wav",
  ".webm": "video/webm",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
  ".zip": "application/zip",
};

export function mimeTypeFor(path: string): string {
  const dot = path.lastIndexOf(".");
  if (dot === -1) {
    return "application/octet-stream";
  }
  return MIME_TYPES[path.slice(dot).toLowerCase()] ?? "application/octet-stream";
}

export type StaticFileReader = (path: string) => Promise<Uint8Array | null>;

export async function readFileOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

export function staticFileCandidates(pathname: string): [string, ...string[]] {
  const path = pathname.replaceAll(/^\/+|\/+$/gu, "");
  if (path === "") {
    return ["index.html"];
  }
  return [path, `${path}.html`, `${path}/index.html`];
}

export interface StaticResolverOptions {
  cacheAssets?: boolean | undefined;
  csp?: string | undefined;
  maxCacheBytes?: number | undefined;
  rules?: readonly StaticHeaderRule[] | undefined;
}

export type StaticResolver = (pathname: string, request: Request) => Promise<Response | null>;

export function createStaticResolver(
  outDir: string,
  read: StaticFileReader = readFileOrNull,
  options: StaticResolverOptions = {},
): StaticResolver {
  const cache = createStaticHitCache<AssetHit>(options.maxCacheBytes ?? 16 * 1024 * 1024, 512);
  async function probe(pathname: string): Promise<AssetHit | null> {
    const candidates = staticFileCandidates(pathname),
      [first] = candidates,
      firstBody = await read(join(outDir, first));
    if (firstBody !== null) {
      return { assetPath: first, body: firstBody };
    }
    const probed = await Promise.all(
      candidates.slice(1).map(async (candidate) => ({
        assetPath: candidate,
        body: await read(join(outDir, candidate)),
      })),
    );
    for (const { assetPath, body } of probed) {
      if (body !== null) {
        return { assetPath, body };
      }
    }
    return null;
  }
  return async (pathname) => {
    if (pathname === "/_headers" || pathname === "/_redirects") {
      return null;
    }
    let hit = cache.get(pathname);
    if (hit === undefined) {
      hit = await probe(pathname);
      cache.store(pathname, hit);
    } else if (hit !== null) {
      cache.touch(pathname, hit);
    }
    if (hit === null) {
      return null;
    }
    const { assetPath } = hit;
    return applyStaticHeaders({
      assetPath,
      cacheAssets: options.cacheAssets,
      csp: options.csp,
      pathname,
      response: new Response(new Uint8Array(hit.body), {
        headers: { "content-type": mimeTypeFor(assetPath) },
      }),
      rules: options.rules ?? [],
    });
  };
}
