import { join } from "node:path";
import type { BackendInputs } from "./backend-inputs.ts";
import { alternateHrefs } from "@kamski-js/i18n";
import {
  type buildRouteManifest,
  type FeedOutput,
  type KamskiConfig,
  loadOgImageRenderer,
  navigationSpread,
  renderDocument,
} from "@kamski-js/frontend/internal/build";
import type { FrameworkEntries } from "./framework-paths.ts";
import type { OpenApiOptions } from "@kamski-js/core";
import { isErrorPagePath, type RenderedRoute } from "./build-helpers.ts";
import {
  copyFileWithDirs,
  recordWritten,
  writeFileWithDirs,
  writeTrackedFile,
} from "@kamski-js/core/node";

import { routeTypesSource } from "./entry-sources.ts";
import { pageCacheGenerationId } from "./page-cache-source.ts";
import type { GeneratedPageMessages } from "./i18n-messages.ts";
import { serverEntrySource } from "./server-entry.ts";

import { pluginModuleSpecifier } from "./plugin-outputs.ts";
import { renderSitemapXml, type SitemapAlternate } from "./sitemap.ts";
import { writeOgImage } from "./og-output.ts";

function outputPathFor(outDir: string, path: string): string {
  if (isErrorPagePath(path)) {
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
      throw new Error(
        `duplicate feed path ${JSON.stringify(feed.path)}: feed paths are unique, so each feed declares its own path`,
      );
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
  publicFiles: readonly string[];
  root: string;
  loaderSrc: string | undefined;
  stylesheets?: readonly string[] | undefined;
  written: string[];
}): Promise<void> {
  const renderer = await loadOgImageRenderer(args.root, args.config);
  const targets = await Promise.all(
    args.routes.map(async (route) => {
      const og = await writeOgImage({ ...args, renderer }, route);
      const meta =
        route.meta === undefined
          ? undefined
          : { ...route.meta, ...(og === undefined ? {} : { image: og }) };
      const html = renderDocument({
          ...alternateHrefs(route.alternates, args.config.site, args.config.i18n?.defaultLocale),
          lang: route.locale,
          page: route.page,
          pathname: route.path,
          title: route.title,
          ...(meta === undefined ? {} : { meta }),
          ...(args.config.site === undefined ? {} : { site: args.config.site }),
          ...(args.config.pwa === undefined ? {} : { pwa: args.config.pwa }),
          ...(args.loaderSrc === undefined ? {} : { loaderSrc: args.loaderSrc }),
          ...(args.stylesheets === undefined ? {} : { stylesheets: args.stylesheets }),
          ...navigationSpread({
            islandCount: route.page.islands.length,
            loaderSrc: args.loaderSrc,
            navigation: route.navigation,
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
      paths: args.pagePaths.filter((path) => !isErrorPagePath(path)),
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
  backendInputs: BackendInputs;
  feedsFiles: string[];
  framework: Pick<FrameworkEntries, "internal" | "markdown">;
  islandFiles: string[];
  islandsAbs: string;
  openapi: OpenApiOptions | null;
  dev?: boolean | undefined;
  pageCacheGeneration?: string | undefined;
  pageMessages?: GeneratedPageMessages | undefined;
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
      site: args.config.site,
      siteOverrideEnv: args.config.siteOverrideEnv,
      middlewareFile: args.manifest.middlewareFiles.find((file) => !file.includes("/")) ?? null,
      notfoundFile: args.manifest.notfoundFile,
      openapi: args.openapi,
      plugins: (args.config.plugins ?? []).flatMap((plugin) =>
        plugin.server === undefined
          ? []
          : [
              {
                exportName: plugin.server.export ?? "default",
                name: plugin.name,
                optionsJson:
                  plugin.server.options === undefined
                    ? null
                    : JSON.stringify(plugin.server.options),
                specifier: pluginModuleSpecifier(args.root, plugin.server.module),
              },
            ],
      ),
      pageCacheFile: join(args.workDir, "page-cache.ts"),
      pageCacheGeneration: args.pageCacheGeneration ?? pageCacheGenerationId(),
      pageMessages: args.pageMessages,
      pages: args.manifest.routes,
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
      pages: args.manifest.routes,
      prefixDefaultLocale: args.config.i18n?.prefixDefaultLocale,
    });
  await Promise.all([
    writeFileWithDirs(serverEntry, source),
    writeFileWithDirs(join(args.workDir, "types.d.ts"), types),
  ]);
  return serverEntry;
}
