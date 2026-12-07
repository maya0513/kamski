/**
 * 静的成果物の解決：アダプタがランタイムの核へ注入する
 * StaticResolver の共通実装。候補の順序（[相対パス,
 * 相対パス.html, 相対パス/index.html]、"/" は index.html のみ）と
 * 解決結果のメモ化は全アダプタで同じであり、ファイル読み込みの
 * 方法だけがアダプタごとに違う（Node は fs、Bun は Bun.file、
 * Deno は Deno.readFile）。読み込み関数を差し替えられる形にして
 * ここに一本化する（以前は Node アダプタの中にだけあった）。
 */
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import type { StaticResolver } from "./runtime.ts";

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

/** ファイルを読む。無ければ（読めなければ）null を返す。 */
export type StaticFileReader = (path: string) => Promise<Uint8Array | null>;

/** Node の fs による既定の読み込み。 */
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

/**
 * 静的解決を作る。ビルド済みの出力は稼働中は変わらないため、
 * 解決結果（当たらなかったことも含む）を pathname ごとに覚え、
 * リクエストごとのファイル読み込みを避ける。
 */
export function createStaticResolver(
  outDir: string,
  read: StaticFileReader = readFileOrNull,
): StaticResolver {
  const cache = new Map<string, StaticHit | null>();
  const probe = async (pathname: string): Promise<StaticHit | null> => {
    const rel = pathname === "/" ? "index.html" : pathname.slice(1),
      candidates = pathname === "/" ? [rel] : [rel, `${rel}.html`, join(rel, "index.html")],
      // Candidate は URL の pathname 由来であり、正規化で `..` は到達しない。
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
      // 読み込み側のバッファ（Buffer のプール等）をそのまま渡さず、
      // そのファイルのバイト列だけを持つコピーを保持する。
      body: new Uint8Array(hitBody),
      contentType: MIME_TYPES[extname(hit.candidate)] ?? "application/octet-stream",
    };
  };
  return async (pathname: string): Promise<Response | null> => {
    let hit = cache.get(pathname);
    if (hit === undefined) {
      hit = await probe(pathname);
      cache.set(pathname, hit);
    }
    if (hit === null) {
      return null;
    }
    return new Response(hit.body, {
      headers: { "content-type": hit.contentType },
      status: 200,
    });
  };
}
