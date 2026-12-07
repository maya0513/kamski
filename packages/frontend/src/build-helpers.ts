/**
 * ビルドの補助部品。buildApp 本体から切り出した、結果の振り分けと
 * 型付きクライアントの書き出しを置く（build.ts の行数予算のため
 * でもあるが、責務としても独立している）。
 */
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { clientModuleSource } from "./client-module.ts";
import type { PageMeta } from "./manifest.ts";
import type { RenderedPage } from "./render.ts";

/** 描画できたルート1件（renderAll の成功側）。 */
export interface RenderedRoute {
  path: string;
  title: string;
  meta: PageMeta | undefined;
  page: RenderedPage;
}

/** 生成エントリの renderAll が返す1件（成功かスキップか）。 */
export type RenderAllItem = RenderedRoute | { path: string; skipped: true; note?: string };

/** 描画結果を、描画できたルートとスキップ分に分ける。 */
export function partitionRendered(rendered: readonly RenderAllItem[]): {
  routes: RenderedRoute[];
  skipped: string[];
  notes: string[];
} {
  const routes: RenderedRoute[] = [];
  const skipped: string[] = [];
  const notes: string[] = [];
  for (const item of rendered) {
    if ("skipped" in item) {
      skipped.push(item.path);
      if (item.note !== undefined) {
        notes.push(item.note);
      }
    } else {
      routes.push(item);
    }
  }
  return { notes, routes, skipped };
}

/**
 * CSR ナビゲーションのスクリプトを文書に足す条件の振り分け。
 * 有効化されていて、island のないページ（loader が出ないページ）
 * のときだけ navigationSrc を渡す。build・runtime・dev の3か所が
 * 同じ規則を使う。
 */
export function navigationSpread(args: {
  navigation: boolean;
  loaderSrc: string | undefined;
  islandCount: number;
}): { navigationSrc?: string } {
  if (args.navigation && args.loaderSrc !== undefined && args.islandCount === 0) {
    return { navigationSrc: args.loaderSrc };
  }
  return {};
}

/**
 * 生成エントリに差し込む、load ページの明示キャッシュの配線。
 * 宣言の検証はエントリの読み込み時に行い（不正な宣言は起動時に
 * 落ちる）、無効化の窓口として invalidatePageCache を公開する。
 */
export function pageCacheSource(): string[] {
  return [
    "const pageCacheDecls = new Map<string, { ttlMs: number; tags: string[] }>();",
    "for (const [pattern, mod] of Object.entries(modules)) {",
    "  if (mod.cache !== undefined) {",
    "    pageCacheDecls.set(pattern, normalizePageCache(pattern, mod.cache));",
    "  }",
    "}",
    "const pageCache = new PageCache<{ title: string; meta: PageMeta | undefined; page: RenderedPage }>();",
    "export function invalidatePageCache(tags: string[]): void {",
    "  pageCache.invalidateTags(tags);",
    "}",
  ];
}

/**
 * 型付きクライアント（.kamski/client.ts）を書き出す。
 * エンドポイントのないアプリでは生成しない。
 */
export async function writeClientModule(
  workDir: string,
  endpointList: readonly { file: string; method: string; path: string }[],
  endpointsAbsDir: string,
): Promise<void> {
  if (endpointList.length === 0) {
    return;
  }
  await writeFile(
    join(workDir, "client.ts"),
    clientModuleSource({
      endpoints: endpointList.map((ep) => ({
        absPath: join(endpointsAbsDir, ep.file),
        key: `${ep.method} ${ep.path}`,
        method: ep.method,
        path: ep.path,
      })),
    }),
  );
}
