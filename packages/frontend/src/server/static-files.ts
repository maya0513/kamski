import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { staticFileCandidates, type StaticResolver } from "../routing/runtime.ts";
import { applyStaticHeaders, type StaticHeaderRule } from "../routing/security-headers.ts";
import { createStaticHitCache } from "./static-cache.ts";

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
  return MIME_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream";
}

export type StaticFileReader = (path: string) => Promise<Uint8Array | null>;

export async function readFileOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

interface StaticHit {
  assetPath: string;
  body: Uint8Array<ArrayBuffer>;
  contentType: string;
}

function hitFor(candidate: string, body: Uint8Array): StaticHit {
  return {
    assetPath: candidate,
    body: new Uint8Array(body),
    contentType: mimeTypeFor(candidate),
  };
}

const MAX_STATIC_CACHE_BYTES = 32 * 1024 * 1024;

export interface StaticResolverOptions {
  csp?: string | undefined;
  maxCacheBytes?: number | undefined;
  rules?: readonly StaticHeaderRule[] | undefined;
}

export function createStaticResolver(
  outDir: string,
  read: StaticFileReader = readFileOrNull,
  options?: StaticResolverOptions,
): StaticResolver {
  const maxCacheBytes = options?.maxCacheBytes ?? MAX_STATIC_CACHE_BYTES,
    csp = options?.csp,
    rules = options?.rules ?? [];
  const cache = createStaticHitCache<StaticHit | null>(maxCacheBytes);
  const probe = async (pathname: string): Promise<StaticHit | null> => {
    const [first, ...rest] = staticFileCandidates(pathname),
      firstBody = await read(join(outDir, first));
    if (firstBody !== null) {
      return hitFor(first, firstBody);
    }
    if (rest.length === 0) {
      return null;
    }
    const attempts = await Promise.all(
        rest.map(async (candidate) => {
          const body = await read(join(outDir, candidate));
          return { body, candidate };
        }),
      ),
      hit = attempts.find((attempt) => attempt.body !== null),
      hitBody = hit?.body ?? null;
    if (hit === undefined || hitBody === null) {
      return null;
    }
    return hitFor(hit.candidate, hitBody);
  };
  const respond = (pathname: string, hit: StaticHit | null): Response | null =>
    hit === null
      ? null
      : applyStaticHeaders({
          assetPath: hit.assetPath,
          csp,
          pathname,
          response: new Response(hit.body, {
            headers: { "content-type": hit.contentType },
            status: 200,
          }),
          rules,
        });
  return (pathname: string): Promise<Response | null> | Response | null => {
    if (pathname === "/_headers" || pathname === "/_redirects") {
      return null;
    }
    const hit = cache.get(pathname);
    if (hit !== undefined) {
      return respond(pathname, hit);
    }
    return (async (): Promise<Response | null> => {
      const probed = await probe(pathname);
      cache.store(pathname, probed);
      return respond(pathname, probed);
    })();
  };
}
