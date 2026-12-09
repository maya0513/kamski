import { cp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { collectBackendInputs } from "./backend-inputs.ts";
import { openapiArg, type RenderedRoute } from "./build-helpers.ts";
import { loadVite } from "./lazy-vite.ts";
import { navigationSpread } from "../routing/navigation.ts";
import { islandNameFromFile } from "../render/island.ts";
import type { KamskiConfig } from "../config.ts";
import {
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
  serverEntrySource,
  serverEntryTypesSource,
} from "./server-entry.ts";
import type { buildRouteManifest } from "../routing/manifest.ts";
import { renderDocument } from "../render/render.ts";
import { renderSitemapXml } from "./sitemap.ts";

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

export async function writeBuildExtras(args: {
  site: string | undefined;
  pagePaths: readonly string[];
  feedOutputs: readonly { path: string; xml: string }[];
  imageFiles: readonly string[];
  stagingDir: string;
  outDir: string;
  root: string;
  written: string[];
  workDir: string;
  frameworkInternal: string;
}): Promise<void> {
  await writeFile(
    join(args.workDir, "server", "entry-server.d.ts"),
    serverEntryTypesSource(args.frameworkInternal),
  );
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

export interface ClientAssetsArgs {
  root: string;
  workDir: string;
  outDir: string;
  islandFiles: string[];
  islandsAbs: string;
  usedIslandNames: Set<string>;
  frameworkClient: string;
  alias: { find: string | RegExp; replacement: string }[];
  written: string[];
  navigation: boolean;
}

export interface ViteBuildOutput {
  output: { fileName: string }[];
}

export async function buildClientAssets(args: ClientAssetsArgs): Promise<string> {
  const islandInputs: Record<string, string> = {};
  for (const file of args.islandFiles) {
    const name = islandNameFromFile(file);
    if (args.usedIslandNames.has(name)) {
      const entry = join(args.workDir, `entry-island-${name}.tsx`);
      await writeFile(entry, islandEntrySource(join(args.islandsAbs, file)));
      islandInputs[`islands/${name}`] = entry;
    }
  }
  const loaderEntry = join(args.workDir, "entry-client.tsx");
  await writeFile(
    loaderEntry,
    loaderEntrySource(args.frameworkClient, { navigation: args.navigation }),
  );
  const { build: viteBuild } = await loadVite();
  const assetsDir = join(args.outDir, "assets"),
    frameworkRoot = join(dirname(args.frameworkClient), ".."),
    clientBuild = (await viteBuild({
      root: args.root,
      configFile: false,
      publicDir: false,
      logLevel: "warn",
      oxc: { jsx: { runtime: "automatic", importSource: "preact" } },
      resolve: { alias: args.alias },
      build: {
        outDir: assetsDir,
        emptyOutDir: true,
        lib: { entry: { client: loaderEntry, ...islandInputs }, formats: ["es"] },
        rolldownOptions: {
          output: { entryFileNames: "[name].js", chunkFileNames: "shared-[hash].js", minify: true },
          treeshake: {
            moduleSideEffects: (id: string): boolean => {
              const path = id.replace(/\?.*$/u, "");
              return !path.startsWith(`${frameworkRoot}/`);
            },
          },
        },
      },
    })) as ViteBuildOutput[];
  for (const built of clientBuild) {
    for (const item of built.output) {
      args.written.push(relative(args.root, join(assetsDir, item.fileName)));
    }
  }
  return "/assets/client.js";
}
