/**
 * ビルドの出力補助：ページ本体以外の出力（sitemap、フィード、
 * 生成画像の写し）と、ページの出力パスの規則。build.ts 本体から
 * 切り出した、結果の書き出しだけを担う部品。
 */
import { cp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { collectBackendInputs } from "./backend-inputs.ts";
import { navigationSpread, openapiArg, type RenderedRoute } from "./build-helpers.ts";
import type { KamskiConfig } from "../config.ts";
import { routeTypesSource, serverEntrySource } from "./server-entry.ts";
import type { buildRouteManifest } from "../routing/manifest.ts";
import { renderDocument } from "../render/render.ts";
import { renderSitemapXml } from "./sitemap.ts";

/** ページの具体パスから出力ファイルのパスを引く。 */
export function outputPathFor(outDir: string, path: string): string {
  if (path === "/404") {
    return join(outDir, "404.html");
  }
  if (path === "/500") {
    return join(outDir, "500.html");
  }
  if (path === "/") {
    return join(outDir, "index.html");
  }
  return join(outDir, path.slice(1), "index.html");
}

/**
 * Sitemap を書き出す。対象はプリレンダリングされた具体パスから
 * 404／500 を除いたもので、順序は描画結果の順序のままにする。
 */
export async function writeSitemap(args: {
  site: string;
  paths: readonly string[];
  outDir: string;
  root: string;
  written: string[];
}): Promise<void> {
  const target = join(args.outDir, "sitemap.xml");
  await writeFile(target, renderSitemapXml(args.site, args.paths));
  args.written.push(relative(args.root, target));
}

/**
 * フィードの XML を出力先へ書き出す。パスは宣言が持ち、重複は
 * 黙って上書きせずエラーにする（宣言同士の衝突は実行時の優先
 * 順位でごまかさない、という統合の規則と同じ）。
 */
export async function writeFeedFiles(args: {
  feeds: readonly { path: string; xml: string }[];
  outDir: string;
  root: string;
  written: string[];
}): Promise<void> {
  const seen = new Set<string>();
  const targets = args.feeds.map((feed) => {
    if (seen.has(feed.path)) {
      throw new Error(`duplicate feed path: ${feed.path}`);
    }
    seen.add(feed.path);
    const target = join(args.outDir, feed.path.slice(1));
    return { feed, target, written: relative(args.root, target) };
  });
  await Promise.all(
    targets.map(async ({ feed, target }) => {
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, feed.xml);
    }),
  );
  for (const target of targets) {
    args.written.push(target.written);
  }
}

/** プリレンダリング済みページを HTML ファイルとして書き出す。 */
export async function writeRenderedPages(args: {
  routes: readonly RenderedRoute[];
  config: KamskiConfig;
  outDir: string;
  root: string;
  loaderSrc: string | undefined;
  navigation: boolean;
  written: string[];
}): Promise<void> {
  const targets = await Promise.all(
    args.routes.map(async (route) => {
      const html = renderDocument({
          lang: args.config.lang,
          page: route.page,
          title: route.title,
          ...(route.meta === undefined ? {} : { meta: route.meta }),
          ...(args.loaderSrc === undefined ? {} : { loaderSrc: args.loaderSrc }),
          ...navigationSpread({
            islandCount: route.page.islands.length,
            loaderSrc: args.loaderSrc,
            navigation: args.navigation,
          }),
        }),
        target = outputPathFor(args.outDir, route.path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, html);
      return relative(args.root, target);
    }),
  );
  args.written.push(...targets);
}

/** 生成画像（staging）を出力先へ写す。生成が無ければ何もしない。 */
export async function copyGeneratedImages(args: {
  stagingDir: string;
  files: readonly string[];
  outDir: string;
  root: string;
  written: string[];
}): Promise<void> {
  if (args.files.length === 0) {
    return;
  }
  await cp(join(args.stagingDir, "images"), join(args.outDir, "images"), { recursive: true });
  for (const file of args.files) {
    args.written.push(relative(args.root, join(args.outDir, file)));
  }
}

/**
 * ページ以外の出力（生成画像、フィード、sitemap）をまとめて
 * 書き出す。public の複写の後に呼ぶ（フィードと sitemap は
 * フレームワークの生成物を正とし、public の同名ファイルより
 * 後に書く）。
 */
export async function writeBuildExtras(args: {
  site: string | undefined;
  pagePaths: readonly string[];
  feedOutputs: readonly { path: string; xml: string }[];
  imageFiles: readonly string[];
  stagingDir: string;
  outDir: string;
  root: string;
  written: string[];
}): Promise<void> {
  await copyGeneratedImages({
    files: args.imageFiles,
    outDir: args.outDir,
    root: args.root,
    stagingDir: args.stagingDir,
    written: args.written,
  });
  await writeFeedFiles({
    feeds: args.feedOutputs,
    outDir: args.outDir,
    root: args.root,
    written: args.written,
  });
  if (args.site !== undefined) {
    await writeSitemap({
      outDir: args.outDir,
      paths: args.pagePaths.filter((path) => path !== "/404" && path !== "/500"),
      root: args.root,
      site: args.site,
      written: args.written,
    });
  }
}

/** 生成サーバエントリとルート型ファイルを書き出す。書き出したエントリのパスを返す。 */
export async function writeServerEntry(args: {
  root: string;
  workDir: string;
  config: KamskiConfig;
  manifest: ReturnType<typeof buildRouteManifest>;
  pages: ReturnType<typeof buildRouteManifest>["routes"];
  backendInputs: Awaited<ReturnType<typeof collectBackendInputs>>;
  feedsFiles: string[];
  framework: { index: string; internal: string };
  islandFiles: string[];
  islandsAbs: string;
}): Promise<string> {
  const serverEntry = join(args.workDir, "entry-server.tsx");
  await writeFile(
    serverEntry,
    serverEntrySource({
      appFile: args.manifest.appFile,
      backendRouteTable: args.backendInputs.backend?.routeTable ?? null,
      backendDispatch: args.backendInputs.backend?.dispatch ?? null,
      backendIndex: args.backendInputs.backend?.index ?? null,
      endpointsAbsDir: args.backendInputs.endpointsAbsDir,
      endpointsFiles: args.backendInputs.endpointsFiles,
      feedsAbsDir: join(args.root, args.config.feedsDir),
      feedsFiles: args.feedsFiles,
      frameworkInternal: args.framework.internal,
      imagesManifestFile: join(args.workDir, "images.ts"),
      islandFiles: args.islandFiles,
      islandsAbsDir: args.islandsAbs,
      layouts: args.manifest.layouts,
      errorFile: args.manifest.errorFile,
      middlewareFile: args.manifest.middlewareFiles.find((file) => !file.includes("/")) ?? null,
      notfoundFile: args.manifest.notfoundFile,
      openapi: openapiArg(args.config),
      pages: args.pages,
      root: args.root,
      routesDir: args.config.routesDir,
      serverFile: args.backendInputs.serverFile,
    }),
  );
  await writeFile(join(args.workDir, "types.d.ts"), routeTypesSource({ pages: args.pages }));
  return serverEntry;
}
