import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { applyStaticHeaders, type StaticHeaderRule } from "../routing/security-headers.ts";
import { createStaticHitCache, type AssetHit } from "./static-cache.ts";
import { mimeTypeFor, staticFileCandidates } from "./static-file-names.ts";

export { MIME_TYPES, mimeTypeFor, staticFileCandidates } from "./static-file-names.ts";

export type StaticFileReader = (path: string) => Promise<Uint8Array | null>;

export async function readFileOrNull(path: string): Promise<Buffer | null> {
  try {
    return await readFile(path);
  } catch {
    return null;
  }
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
