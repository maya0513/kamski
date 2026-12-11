import { cp, mkdir, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { BackendInputs } from "./backend-inputs.ts";
import type { FeedOutput } from "./feed.ts";
import type { FrameworkAlias, FrameworkEntries } from "./framework-paths.ts";
import type { OpenApiOptions } from "@kamski-js/backend";
import type { RenderedRoute } from "./build-helpers.ts";
import { baseViteOptions, type ViteBuildOutput } from "./server-bundle.ts";
import { loadVite } from "./lazy-vite.ts";
import { navigationSpread } from "../routing/navigation.ts";
import { islandNameFromFile } from "../render/island.ts";
import type { KamskiConfig } from "../config.ts";
import { islandEntrySource, loaderEntrySource, routeTypesSource } from "./entry-sources.ts";
import { serverEntrySource } from "./server-entry.ts";
import type { buildRouteManifest } from "../routing/manifest.ts";
import { renderDocument } from "../render/render.ts";
import { renderSitemapXml } from "./sitemap.ts";

function outputPathFor(outDir: string, path: string): string {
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
  feeds: readonly FeedOutput[];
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

async function copyGeneratedImages(args: {
  workDir: string;
  files: readonly string[];
  outDir: string;
  root: string;
  written: string[];
}): Promise<void> {
  if (args.files.length === 0) {
    return;
  }
  await cp(join(args.workDir, "images"), join(args.outDir, "images"), { recursive: true });
  for (const file of args.files) {
    args.written.push(relative(args.root, join(args.outDir, file)));
  }
}

export async function writeOutDirExtras(args: {
  site: string | undefined;
  pagePaths: readonly string[];
  feedOutputs: readonly FeedOutput[];
  imageFiles: readonly string[];
  outDir: string;
  root: string;
  written: string[];
  workDir: string;
}): Promise<void> {
  await copyGeneratedImages({
    files: args.imageFiles,
    outDir: args.outDir,
    root: args.root,
    workDir: args.workDir,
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
  backendInputs: BackendInputs;
  feedsFiles: string[];
  framework: Pick<FrameworkEntries, "index" | "internal">;
  islandFiles: string[];
  islandsAbs: string;
  openapi: OpenApiOptions | null;
  dev?: boolean | undefined;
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
      openapi: args.openapi,
      pageCacheFile: join(args.workDir, "page-cache.ts"),
      pages: args.pages,
      root: args.root,
      routesDir: args.config.routesDir,
      serverFile: args.backendInputs.serverFile,
      dev: args.dev,
    }),
  );
  await writeFile(join(args.workDir, "types.d.ts"), routeTypesSource({ pages: args.pages }));
  return serverEntry;
}

export interface ClientEntries {
  loaderEntry: string;
  islandInputs: Record<string, string>;
}

export async function writeClientEntries(args: {
  workDir: string;
  islandFiles: readonly string[];
  islandsAbs: string;
  frameworkClient: string;
  navigation: boolean;
}): Promise<ClientEntries> {
  const islandInputs: Record<string, string> = {};
  for (const file of args.islandFiles) {
    const name = islandNameFromFile(file);
    const entry = join(args.workDir, `entry-island-${name}.tsx`);
    await writeFile(entry, islandEntrySource(join(args.islandsAbs, file)));
    islandInputs[`islands/${name}`] = entry;
  }
  const loaderEntry = join(args.workDir, "entry-client.tsx");
  await writeFile(
    loaderEntry,
    loaderEntrySource(args.frameworkClient, { navigation: args.navigation }),
  );
  return { islandInputs, loaderEntry };
}

export async function bundleClientAssets(args: {
  root: string;
  outDir: string;
  entries: ClientEntries;
  frameworkClient: string;
  alias: FrameworkAlias[];
  minify: boolean;
  written?: string[] | undefined;
}): Promise<void> {
  const { build: viteBuild } = await loadVite();
  const frameworkRoot = join(dirname(args.frameworkClient), ".."),
    clientBuild = (await viteBuild({
      ...baseViteOptions(args.root, args.alias),
      build: {
        outDir: args.outDir,
        emptyOutDir: true,
        lib: {
          entry: { client: args.entries.loaderEntry, ...args.entries.islandInputs },
          formats: ["es"],
        },
        rolldownOptions: {
          output: {
            entryFileNames: "[name].js",
            chunkFileNames: "shared-[hash].js",
            ...(args.minify ? { minify: true } : {}),
          },
          ...(args.minify
            ? {
                treeshake: {
                  moduleSideEffects: (id: string): boolean => {
                    const path = id.replace(/\?.*$/u, "");
                    return !path.startsWith(`${frameworkRoot}/`);
                  },
                },
              }
            : {}),
        },
      },
    })) as ViteBuildOutput[];
  if (args.written !== undefined) {
    for (const built of clientBuild) {
      for (const item of built.output) {
        args.written.push(relative(args.root, join(args.outDir, item.fileName)));
      }
    }
  }
}

export async function buildClientLoader(args: {
  root: string;
  workDir: string;
  outDir: string;
  islandFiles: readonly string[];
  islandsAbs: string;
  frameworkClient: string;
  alias: FrameworkAlias[];
  written: string[];
  navigation: boolean;
}): Promise<string | undefined> {
  if (args.islandFiles.length === 0 && !args.navigation) {
    return undefined;
  }
  const entries = await writeClientEntries({
    frameworkClient: args.frameworkClient,
    islandFiles: args.islandFiles,
    islandsAbs: args.islandsAbs,
    navigation: args.navigation,
    workDir: args.workDir,
  });
  await bundleClientAssets({
    alias: args.alias,
    entries,
    frameworkClient: args.frameworkClient,
    minify: true,
    outDir: join(args.outDir, "assets"),
    root: args.root,
    written: args.written,
  });
  return "/assets/client.js";
}
