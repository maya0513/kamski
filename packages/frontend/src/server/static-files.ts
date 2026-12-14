import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { staticFileCandidates, type StaticResolver } from "../routing/runtime.ts";
import { applyStaticHeaders, type StaticHeaderRule } from "../routing/security-headers.ts";

export const MIME_TYPES: Record<string, string> = {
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
    contentType: MIME_TYPES[extname(candidate)] ?? "application/octet-stream",
  };
}

const MAX_CACHE_ENTRIES = 512;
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
  const cache = new Map<string, StaticHit | null>();
  let cacheBytes = 0;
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
  const store = (pathname: string, hit: StaticHit | null): void => {
    const bytes = hit?.body.byteLength ?? 0;
    if (bytes > maxCacheBytes) {
      return;
    }
    const previous = cache.get(pathname);
    if (previous !== undefined) {
      cacheBytes -= previous?.body.byteLength ?? 0;
      cache.delete(pathname);
    }
    while (cache.size >= MAX_CACHE_ENTRIES || cacheBytes + bytes > maxCacheBytes) {
      const oldest = String(cache.keys().next().value),
        evicted = cache.get(oldest);
      cacheBytes -= evicted?.body.byteLength ?? 0;
      cache.delete(oldest);
    }
    cache.set(pathname, hit);
    cacheBytes += bytes;
  };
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
      store(pathname, probed);
      return respond(pathname, probed);
    })();
  };
}
