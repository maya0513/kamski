import { dirname, join } from "node:path";
import type { BackendInputs } from "./backend-inputs.ts";
import {
  alternateHrefs,
  type buildRouteManifest,
  type FeedOutput,
  islandNameFromFile,
  type KamskiConfig,
  navigationSpread,
  renderDocument,
} from "@kamski-js/frontend/internal";
import type { FrameworkAlias, FrameworkEntries } from "./framework-paths.ts";
import type { OpenApiOptions } from "@kamski-js/core";
import { stripQuery, type RenderedRoute } from "./build-helpers.ts";
import {
  copyFileWithDirs,
  recordWritten,
  writeFileWithDirs,
  writeTrackedFile,
} from "@kamski-js/core/node";
import { baseViteOptions, type ViteBuildOutput } from "./server-bundle.ts";
import { loadVite } from "./lazy-vite.ts";

import {
  clientEntrySibling,
  islandEntrySource,
  loaderEntrySource,
  routeTypesSource,
} from "./entry-sources.ts";
import { pageCacheGenerationId } from "./page-cache-source.ts";
import { serverEntrySource } from "./server-entry.ts";

import { renderSitemapXml, type SitemapAlternate } from "./sitemap.ts";

function outputPathFor(outDir: string, path: string): string {
  if (path === "/404" || path === "/500" || path.endsWith("/404") || path.endsWith("/500")) {
    return join(outDir, `${path.slice(1)}.html`);
  }
  if (path === "/") {
    return join(outDir, "index.html");
  }
  return join(outDir, path.slice(1), "index.html");
}

export async function writeSitemap(args: {
  site: string;
  paths: readonly string[];
  alternatesByPath?: ReadonlyMap<string, readonly SitemapAlternate[]> | undefined;
  outDir: string;
  root: string;
  written: string[];
}): Promise<void> {
  await writeTrackedFile({
    content: renderSitemapXml(args.site, args.paths, args.alternatesByPath),
    root: args.root,
    target: join(args.outDir, "sitemap.xml"),
    written: args.written,
  });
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
    return { feed, target };
  });
  const writtenFeeds = await Promise.all(
    targets.map(async ({ feed, target }) => {
      const recorded = await writeTrackedFile({ content: feed.xml, root: args.root, target });
      return recorded;
    }),
  );
  args.written.push(...writtenFeeds);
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
          ...alternateHrefs(route.alternates, args.config.site, args.config.i18n?.defaultLocale),
          lang: route.locale,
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
      const recorded = await writeTrackedFile({ content: html, root: args.root, target });
      return recorded;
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
  await Promise.all(
    args.files.map(async (file) => {
      await copyFileWithDirs(join(args.workDir, "internal", file), join(args.outDir, file));
    }),
  );
  recordWritten(
    args.written,
    args.root,
    args.files.map((file) => join(args.outDir, file)),
  );
}

export async function writeOutDirExtras(args: {
  site: string | undefined;
  pagePaths: readonly string[];
  alternatesByPath?: ReadonlyMap<string, readonly SitemapAlternate[]> | undefined;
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
      alternatesByPath: args.alternatesByPath,
      outDir: args.outDir,
      paths: args.pagePaths.filter(
        (path) =>
          path !== "/404" && path !== "/500" && !path.endsWith("/404") && !path.endsWith("/500"),
      ),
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
  framework: Pick<FrameworkEntries, "index" | "internal" | "markdown">;
  islandFiles: string[];
  islandsAbs: string;
  openapi: OpenApiOptions | null;
  dev?: boolean | undefined;
  pageCacheGeneration?: string | undefined;
}): Promise<string> {
  const serverEntry = join(args.workDir, "internal", "entry-server.tsx"),
    source = serverEntrySource({
      appFile: args.manifest.appFile,
      endpointsAbsDir: args.backendInputs.endpointsAbsDir,
      endpointsFiles: args.backendInputs.endpointsFiles,
      feedsAbsDir: join(args.root, args.config.feedsDir),
      feedsFiles: args.feedsFiles,
      frameworkInternal: args.framework.internal,
      frameworkMarkdown: args.framework.markdown,
      imagesManifestFile: join(args.workDir, "internal", "images.ts"),
      islandFiles: args.islandFiles,
      islandsAbsDir: args.islandsAbs,
      layouts: args.manifest.layouts,
      errorFile: args.manifest.errorFile,
      maxBodyBytes: args.config.maxBodyBytes,
      middlewareFile: args.manifest.middlewareFiles.find((file) => !file.includes("/")) ?? null,
      notfoundFile: args.manifest.notfoundFile,
      openapi: args.openapi,
      pageCacheFile: join(args.workDir, "page-cache.ts"),
      pageCacheGeneration: args.pageCacheGeneration ?? pageCacheGenerationId(),
      pages: args.pages,
      i18n:
        args.config.i18n === undefined
          ? undefined
          : {
              defaultLocale: args.config.i18n.defaultLocale,
              missingContent: args.config.i18n.missingContent,
            },
      root: args.root,
      routesDir: args.config.routesDir,
      serverFile: args.backendInputs.serverFile,
      dev: args.dev,
    }),
    types = routeTypesSource({
      defaultLocale: args.config.i18n?.defaultLocale,
      locales: args.config.i18n?.locales,
      pages: args.pages,
      prefixDefaultLocale: args.config.i18n?.prefixDefaultLocale,
    });
  await Promise.all([
    writeFileWithDirs(serverEntry, source),
    writeFileWithDirs(join(args.workDir, "types.d.ts"), types),
  ]);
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
  const loaderEntry = join(args.workDir, "internal", "entry-client.tsx");
  await Promise.all([
    ...args.islandFiles.map(async (file) => {
      const name = islandNameFromFile(file);
      const entry = join(args.workDir, "internal", `entry-island-${name}.tsx`);
      islandInputs[`islands/${name}`] = entry;
      await writeFileWithDirs(entry, islandEntrySource(join(args.islandsAbs, file)));
    }),
    writeFileWithDirs(
      loaderEntry,
      loaderEntrySource(args.frameworkClient, { navigation: args.navigation }),
    ),
  ]);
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
    clientAlias = [
      {
        find: /^@kamski-js\/frontend$/u,
        replacement: clientEntrySibling(args.frameworkClient, "frontend"),
      },
      {
        find: /^preact\/jsx-(?:dev-)?runtime$/u,
        replacement: clientEntrySibling(args.frameworkClient, "jsx-runtime"),
      },
      ...args.alias,
    ],
    clientBuild = (await viteBuild({
      ...baseViteOptions(args.root, clientAlias),
      build: {
        outDir: args.outDir,
        emptyOutDir: true,
        lib: {
          entry: { client: args.entries.loaderEntry, ...args.entries.islandInputs },
          formats: ["es"],
        },
        rolldownOptions: {
          preserveEntrySignatures: "allow-extension",
          output: {
            entryFileNames: "[name].js",
            chunkFileNames: "shared-[hash].js",
            codeSplitting: {
              groups: [
                {
                  name: "shared",
                  test: (id: string): boolean =>
                    (stripQuery(id).startsWith(`${frameworkRoot}/`) &&
                      /(?:^|\/)(?:islands?|serializer-(?:decode|format))(?:-[^/]*)?\.(?:ts|js)$/u.test(
                        stripQuery(id),
                      )) ||
                    stripQuery(id).endsWith("/preact/dist/preact.mjs"),
                  includeDependenciesRecursively: false,
                },
              ],
            },
            ...(args.minify ? { minify: true } : {}),
          },
          ...(args.minify
            ? {
                treeshake: {
                  moduleSideEffects: (id: string): boolean =>
                    !stripQuery(id).startsWith(`${frameworkRoot}/`),
                },
              }
            : {}),
        },
      },
    })) as ViteBuildOutput[];
  if (args.written !== undefined) {
    recordWritten(
      args.written,
      args.root,
      clientBuild.flatMap((built) => built.output.map((item) => join(args.outDir, item.fileName))),
    );
  }
}

export function clientIslandFiles(
  islandFiles: readonly string[],
  islandTriggers: Record<string, string>,
): string[] {
  return islandFiles.filter((file) => {
    const name = islandNameFromFile(file),
      trigger = islandTriggers[name];
    if (trigger === undefined) {
      throw new Error(
        `island "${name}" (${file}) has no declared hydrate trigger in the server entry`,
      );
    }
    return trigger !== "none";
  });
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
