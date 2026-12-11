import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { staticFileCandidates, type StaticResolver } from "../routing/runtime.ts";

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
  body: Uint8Array<ArrayBuffer>;
  contentType: string;
}

export function createStaticResolver(
  outDir: string,
  read: StaticFileReader = readFileOrNull,
): StaticResolver {
  const cache = new Map<string, StaticHit | null>();
  const probe = async (pathname: string): Promise<StaticHit | null> => {
    const candidates = staticFileCandidates(pathname),
      attempts = await Promise.all(
        candidates.map(async (candidate) => {
          const body = await read(join(outDir, candidate));
          return { body, candidate };
        }),
      ),
      hit = attempts.find((attempt) => attempt.body !== null),
      hitBody = hit?.body ?? null;
    if (hit === undefined || hitBody === null) {
      return null;
    }
    return {
      body: new Uint8Array(hitBody),
      contentType: MIME_TYPES[extname(hit.candidate)] ?? "application/octet-stream",
    };
  };
  const respond = (hit: StaticHit | null): Response | null =>
    hit === null
      ? null
      : new Response(hit.body, {
          headers: {
            "content-type": hit.contentType,
            "referrer-policy": "same-origin",
            "x-content-type-options": "nosniff",
            ...(hit.contentType.startsWith("text/html") ? { "x-frame-options": "SAMEORIGIN" } : {}),
            ...(hit.contentType === "image/svg+xml"
              ? { "content-security-policy": "sandbox" }
              : {}),
          },
          status: 200,
        });
  return (pathname: string): Promise<Response | null> | Response | null => {
    if (pathname === "/_headers" || pathname === "/_redirects") {
      return null;
    }
    const hit = cache.get(pathname);
    if (hit !== undefined) {
      return respond(hit);
    }
    return (async (): Promise<Response | null> => {
      const probed = await probe(pathname);
      if (cache.size >= 512) {
        cache.delete(String(cache.keys().next().value));
      }
      cache.set(pathname, probed);
      return respond(probed);
    })();
  };
}
