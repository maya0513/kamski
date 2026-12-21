import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  assertServerEntryModule,
  clientPageSlug,
  type ExpandedPath,
  type FeedOutput,
  islandNameFromFile,
  type KamskiConfig,
  type RouteManifest,
  type ServerEntryModule,
} from "@kamski-js/frontend/internal/build";
import { createRouter } from "@kamski-js/frontend/internal/dev";
import {
  appClientBoundary,
  bundleClientAssets,
  clientIslandFiles,
  clientLoaderPlan,
  writeClientEntries,
} from "../build/client-assets.ts";

import { scanFiles } from "../build/build-helpers.ts";
import { formatNoteLines, summarizeNotes } from "../build/build-report.ts";
import { collectAppPluginOutputs, hasBuildPlugins } from "../build/plugin-outputs.ts";
import { prepareBuildInputs, type PreparedBuildInputs } from "../build/prepare-build.ts";
import { sitemapPlanForConfig, type SitemapRoute } from "../build/sitemap.ts";
import { localizePath } from "@kamski-js/i18n";
import { errorMessage } from "@kamski-js/core/internal";
import {
  buildServerBundle,
  contentRuntimePlugin,
  writeServerEntryTypes,
} from "../build/server-bundle.ts";
import { mergeStylesheets } from "../build/stylesheets.ts";
import { assertVitePluginDeclarationUnchanged, vitePluginLoader } from "../build/vite-plugins.ts";

import type { DevContext, DevState } from "./dev-context.ts";

function devSitemapPaths(args: {
  config: KamskiConfig;
  manifest: RouteManifest;
  mod: ServerEntryModule;
  staticPaths: Record<string, ExpandedPath[]>;
}): string[] {
  const locales = args.config.i18n === undefined ? [args.config.lang] : args.config.i18n.locales,
    routes: SitemapRoute[] = [];
  for (const route of args.manifest.routes.filter(
    (candidate) => args.mod.pageDeclarations[candidate.pattern]?.render === "static",
  )) {
    const unlocalized = route.pattern.includes("[")
      ? [...new Set((args.staticPaths[route.pattern] as ExpandedPath[]).map((entry) => entry.path))]
      : [route.pattern];
    for (const path of unlocalized) {
      for (const locale of locales) {
        routes.push({
          path:
            args.config.i18n === undefined ? path : localizePath(path, locale, args.config.i18n),
          pattern: route.pattern,
        });
      }
    }
  }
  return sitemapPlanForConfig({
    config: args.config,
    declarations: args.mod.pageDeclarations,
    routes,
  }).paths;
}

async function devPluginOutputs(args: {
  alias: Parameters<typeof collectAppPluginOutputs>[0]["alias"];
  concretePages: string[];
  config: KamskiConfig;
  ctx: DevContext;
  feedOutputs: FeedOutput[];
  manifest: RouteManifest;
  mod: ServerEntryModule;
}): Promise<{ path: string; content: string }[]> {
  const { alias, concretePages, config, ctx, feedOutputs, manifest, mod } = args;
  if (!hasBuildPlugins(config)) {
    return [];
  }
  return collectAppPluginOutputs({
    alias,
    cacheBust: String(ctx.stamp),
    config,
    endpoints: mod.endpointList,
    feeds: feedOutputs.map((feed) => feed.path),
    health: mod.health,
    pages: concretePages,
    publicFiles: await scanFiles(join(ctx.root, config.publicDir)),
    reservedPages: [...concretePages, ...manifest.routes.map((route) => route.pattern)],
    root: ctx.root,
    workDir: ctx.workDir,
    writtenPaths: [],
  });
}

function devPrepareArgs(ctx: DevContext): {
  onPreparePlugins(plugins: DevContext["preparePlugins"]): void;
  prepareChangedFiles: readonly string[] | null;
} {
  const { changedFiles } = ctx;
  ctx.changedFiles = [];
  return {
    onPreparePlugins: (plugins): void => {
      ctx.preparePlugins = plugins;
      ctx.preparePrimed = true;
    },
    prepareChangedFiles: ctx.preparePrimed ? changedFiles : null,
  };
}

async function devClientEntries(args: {
  ctx: DevContext;
  mod: ServerEntryModule;
  prepared: PreparedBuildInputs;
}): ReturnType<typeof writeClientEntries> {
  const { ctx, mod, prepared } = args,
    { config, framework, islandFiles, islandsAbs, manifest, pageMessages } = prepared,
    clientFiles = clientIslandFiles(islandFiles, mod.islandTriggers),
    plan = clientLoaderPlan({
      islandCount: clientFiles.length,
      config,
      declarations: mod.pageDeclarations,
      layoutDeclarations: mod.layoutDeclarations,
      layouts: manifest.layouts,
      pageMessages,
      pages: manifest.routes,
    }),
    expectedEntries = new Set([
      ...clientFiles.map((file) => `entry-island-${islandNameFromFile(file)}.tsx`),
      ...plan.pageFiles.map((page) => `entry-page-${clientPageSlug(page.pattern)}.tsx`),
    ]),
    workDirFiles = await readdir(join(ctx.workDir, "internal"));
  await Promise.all(
    workDirFiles
      .filter(
        (file) =>
          (file.startsWith("entry-island-") || file.startsWith("entry-page-")) &&
          !expectedEntries.has(file),
      )
      .map(async (file) => {
        await rm(join(ctx.workDir, "internal", file));
      }),
  );
  return writeClientEntries({
    frameworkClient: framework.client,
    islandFiles: clientFiles,
    islandsAbs,
    loader: plan.loader,
    pageFiles: plan.pageFiles,
    routesAbs: join(ctx.root, config.routesDir),
    workDir: ctx.workDir,
  });
}

async function devRuntimeModule(args: {
  buildOnlyCollections: readonly string[];
  ctx: DevContext;
  loadPlugins: ReturnType<typeof vitePluginLoader>;
  mod: ServerEntryModule;
  serverAlias: Parameters<typeof buildServerBundle>[0]["alias"];
  serverCssFiles: string[];
  serverEntry: string;
}): Promise<{ cssFiles: string[]; mod: ServerEntryModule }> {
  const { buildOnlyCollections, ctx, loadPlugins, mod, serverAlias, serverCssFiles, serverEntry } =
    args;
  if (buildOnlyCollections.length === 0) {
    return { cssFiles: serverCssFiles, mod };
  }
  const runtimeBundleFiles = await buildServerBundle({
    alias: serverAlias,
    entry: serverEntry,
    outDir: join(ctx.workDir, "internal", "server"),
    plugins: [
      contentRuntimePlugin(join(ctx.workDir, "internal", "content-runtime.ts")),
      ...(await loadPlugins()),
    ],
    root: ctx.root,
  });
  ctx.stamp += 1;
  return {
    cssFiles: runtimeBundleFiles
      .filter((file) => file.endsWith(".css"))
      .map((file) => join(ctx.workDir, "internal", "server", file)),
    mod: assertServerEntryModule(
      await import(`${pathToFileURL(ctx.bundleFile).href}?t=${ctx.stamp}`),
    ),
  };
}

export async function buildPass(ctx: DevContext, notify = true): Promise<void> {
  ctx.stats.builds += 1;
  try {
    const prepared = await prepareBuildInputs({
      dev: true,
      includeOpenApi: false,
      onConfig: (config) => {
        ctx.config = config;
      },
      ...devPrepareArgs(ctx),
      onWorkersVariants: (count) => {
        ctx.workersVariants = count;
      },
      pageCacheGeneration: ctx.pageCacheGeneration,
      root: ctx.root,
      workDir: ctx.workDir,
    });
    const {
      alias,
      backendInputs,
      buildOnlyCollections,
      config,
      contentDirs,
      framework,
      manifest,
      notes,
      serverAlias,
      serverEntry,
    } = prepared;
    if (notes.length > 0) {
      for (const line of formatNoteLines(summarizeNotes(notes), false, false)) {
        console.warn(line);
      }
    }
    ctx.contentDirs = contentDirs;
    assertVitePluginDeclarationUnchanged(ctx.vitePluginKey, config);
    const loadPlugins = vitePluginLoader({
        alias,
        config,
        root: ctx.root,
        workDir: ctx.workDir,
      }),
      clientPlugins = await loadPlugins(),
      serverBundleFiles = await buildServerBundle({
        alias: serverAlias,
        entry: serverEntry,
        outDir: join(ctx.workDir, "internal", "server"),
        plugins: await loadPlugins(),
        root: ctx.root,
      }),
      serverCssFiles = serverBundleFiles
        .filter((file) => file.endsWith(".css"))
        .map((file) => join(ctx.workDir, "internal", "server", file));
    await writeServerEntryTypes({
      frameworkInternal: framework.internal,
      serverDir: join(ctx.workDir, "internal", "server"),
      workers: false,
    });
    ctx.stamp += 1;
    const mod = assertServerEntryModule(
      await import(`${pathToFileURL(ctx.bundleFile).href}?t=${ctx.stamp}`),
    );
    const entries = await devClientEntries({ ctx, mod, prepared });
    const [[feedOutputs, staticPaths], clientCssFiles] = await Promise.all([
      (async (): Promise<[FeedOutput[], Record<string, ExpandedPath[]>]> => {
        const paths = await mod.enumerateStaticPaths(config);
        return [await mod.renderFeeds(config), paths];
      })(),
      bundleClientAssets({
        alias,
        boundary: appClientBoundary(ctx.root, config, backendInputs),
        entries,
        frameworkClient: framework.client,
        minify: false,
        outDir: ctx.assetsDir,
        plugins: clientPlugins,
        root: ctx.root,
      }),
    ]);
    const concretePages = devSitemapPaths({ config, manifest, mod, staticPaths }),
      pluginOutputs = await devPluginOutputs({
        alias,
        concretePages,
        config,
        ctx,
        feedOutputs,
        manifest,
        mod,
      });
    const runtime = await devRuntimeModule({
      buildOnlyCollections,
      ctx,
      loadPlugins,
      mod,
      serverAlias,
      serverCssFiles,
      serverEntry,
    });
    const hasStylesheet = await mergeStylesheets({
        remove: clientCssFiles,
        sources: [...runtime.cssFiles, ...clientCssFiles],
        target: join(ctx.assetsDir, "client.css"),
      }),
      state: DevState = {
        buildModule: mod,
        config,
        feeds: new Map(feedOutputs.map((feed) => [feed.path, feed.xml])),
        pluginOutputs: new Map(pluginOutputs.map((output) => [output.path, output.content])),
        hasError: manifest.errorFile !== null,
        hasNotfound: manifest.notfoundFile !== null,
        module: runtime.mod,
        pages: createRouter(manifest.routes.map((r) => ({ pattern: r.pattern, value: r.pattern }))),
        stylesheets: hasStylesheet ? ["/assets/client.css"] : [],
      };
    ctx.status = { state };
    if (notify) {
      broadcastReload(ctx);
    }
  } catch (error) {
    const message = errorMessage(error);
    ctx.status = { error: message, stack: error instanceof Error ? error.stack : undefined };
    console.error(`kamski dev: build failed: ${message}`);
  }
}

function broadcastReload(ctx: DevContext): void {
  ctx.stats.broadcasts += 1;
  for (const client of ctx.clients) {
    client.write("data: reload\n\n");
  }
}
