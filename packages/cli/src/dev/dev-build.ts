import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  assertServerEntryModule,
  clientPageSlug,
  type FeedOutput,
  islandNameFromFile,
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

import { publicFilePathname, scanFiles } from "../build/build-helpers.ts";
import { collectAppPluginOutputs, hasBuildPlugins } from "../build/plugin-outputs.ts";
import { prepareBuildInputs } from "../build/prepare-build.ts";
import { sitemapPlanForConfig } from "../build/sitemap.ts";
import { localizePath } from "@kamski-js/i18n";
import { buildServerBundle, writeServerEntryTypes } from "../build/server-bundle.ts";

import type { DevContext, DevState } from "./dev-context.ts";

async function validateStaticPaths(
  mod: ServerEntryModule,
  config: Parameters<ServerEntryModule["enumerateStaticPaths"]>[0],
): Promise<Record<string, { path: string }[]>> {
  const paths = await mod.enumerateStaticPaths(config);
  return paths;
}

function devSitemapPaths(args: {
  config: Parameters<ServerEntryModule["enumerateStaticPaths"]>[0];
  manifest: { routes: { pattern: string }[] };
  mod: ServerEntryModule;
  staticPaths: Record<string, { path: string }[]>;
}): string[] {
  const locales = args.config.i18n === undefined ? [args.config.lang] : args.config.i18n.locales,
    routes: { path: string; pattern: string }[] = [];
  for (const route of args.manifest.routes.filter(
    (candidate) => args.mod.pageDeclarations[candidate.pattern]?.render === "static",
  )) {
    const unlocalized = route.pattern.includes("[")
      ? [
          ...new Set(
            (args.staticPaths[route.pattern] as { path: string }[]).map((entry) => entry.path),
          ),
        ]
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

export async function buildPass(ctx: DevContext, notify = true): Promise<void> {
  ctx.stats.builds += 1;
  try {
    const prepared = await prepareBuildInputs({
      dev: true,
      includeOpenApi: false,
      onConfig: (config) => {
        ctx.config = config;
      },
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
      config,
      contentDirs,
      framework,
      islandFiles,
      islandsAbs,
      manifest,
      notes,
      pageMessages,
      serverAlias,
      serverEntry,
    } = prepared;
    for (const note of notes) {
      console.warn(note);
    }
    ctx.contentDirs = contentDirs;
    await buildServerBundle({
      alias: serverAlias,
      entry: serverEntry,
      outDir: join(ctx.workDir, "internal", "server"),
      root: ctx.root,
    });
    await writeServerEntryTypes({
      frameworkInternal: framework.internal,
      serverDir: join(ctx.workDir, "internal", "server"),
      workers: false,
    });
    ctx.stamp += 1;
    const mod = assertServerEntryModule(
      await import(`${pathToFileURL(ctx.bundleFile).href}?t=${ctx.stamp}`),
    );
    const clientFiles = clientIslandFiles(islandFiles, mod.islandTriggers),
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
    const entries = await writeClientEntries({
      frameworkClient: framework.client,
      islandFiles: clientFiles,
      islandsAbs,
      loader: plan.loader,
      pageFiles: plan.pageFiles,
      routesAbs: join(ctx.root, config.routesDir),
      workDir: ctx.workDir,
    });
    const [[feedOutputs, staticPaths]] = await Promise.all([
      (async (): Promise<[FeedOutput[], Record<string, { path: string }[]>]> => {
        const paths = await validateStaticPaths(mod, config);
        return [await mod.renderFeeds(config), paths];
      })(),
      bundleClientAssets({
        alias,
        boundary: appClientBoundary(ctx.root, config, backendInputs),
        entries,
        frameworkClient: framework.client,
        minify: false,
        outDir: ctx.assetsDir,
        root: ctx.root,
      }),
    ]);
    const concretePages = devSitemapPaths({ config, manifest, mod, staticPaths }),
      pluginOutputs = hasBuildPlugins(config)
        ? await collectAppPluginOutputs({
            alias,
            cacheBust: String(ctx.stamp),
            config,
            endpoints: mod.endpointList,
            feeds: feedOutputs.map((feed) => feed.path),
            health: mod.health,
            pages: concretePages,
            publicFiles: await scanFiles(join(ctx.root, config.publicDir)),
            publicPathname: (file) => publicFilePathname(file),
            reservedPages: [...concretePages, ...manifest.routes.map((route) => route.pattern)],
            root: ctx.root,
            workDir: ctx.workDir,
            writtenPaths: [],
          })
        : [];
    const state: DevState = {
      config,
      feeds: new Map(feedOutputs.map((feed) => [feed.path, feed.xml])),
      pluginOutputs: new Map(pluginOutputs.map((output) => [output.path, output.content])),
      hasError: manifest.errorFile !== null,
      hasNotfound: manifest.notfoundFile !== null,
      module: mod,
      pages: createRouter(manifest.routes.map((r) => ({ pattern: r.pattern, value: r.pattern }))),
    };
    ctx.status = { state };
    if (notify) {
      broadcastReload(ctx);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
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
