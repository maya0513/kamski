import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { createRouter } from "@kamski-js/frontend/internal";
import { scanFiles } from "../build/build-helpers.ts";
import { appClientBoundary, clientIslandFiles, clientLoaderPlan } from "../build/client-assets.ts";
import { clientBoundaryOptions } from "../build/client-boundary.ts";
import { islandEntrySource, loaderEntrySource, pageEntrySource } from "../build/entry-sources.ts";
import { collectAppPluginOutputs } from "../build/plugin-outputs.ts";
import { pwaReservedPaths } from "../build/pwa-output.ts";
import { sitemapPlan } from "../build/sitemap.ts";
import { bundleWithVite } from "../build/server-bundle.ts";
import { collectBuildStylesheets } from "../build/stylesheets.ts";
import type { DevContext, DevState } from "./dev-context.ts";

import { errorMessage } from "../build/shared.ts";

function islandName(file: string): string {
  return (file.split("/").at(-1) as string).replace(/\.(?:tsx|ts|jsx|js)$/u, "");
}

import { prepareDev, renderDev } from "./dev-build-phases.ts";
async function devPluginOutputs(
  ctx: DevContext,
  prepared: Awaited<ReturnType<typeof prepareDev>>,
  rendered: Awaited<ReturnType<typeof renderDev>>,
) {
  const { alias, config, workDir } = prepared;
  const { buildModule, feeds, manifest, module, publicFiles } = rendered;
  const staticPaths: Record<string, { path: string }[]> = await buildModule
    .enumerateStaticPaths(config)
    .catch(() => ({}));
  const pluginRoutes = Object.entries(module.pageDeclarations).flatMap(([pattern, declaration]) => {
    if (declaration.render !== "static") {
      return [];
    }
    if (pattern.includes("[")) {
      return (staticPaths[pattern] ?? []).map((entry) => ({ path: entry.path, pattern }));
    }
    const locales = config.i18n?.locales ?? [config.lang];
    return locales.map((locale) => {
      const prefix =
        config.i18n === undefined ||
        (locale === config.i18n.defaultLocale && !config.i18n.prefixDefaultLocale)
          ? ""
          : `/${locale}`;
      return { path: `${prefix}${pattern === "/" ? "" : pattern}` || "/", pattern };
    });
  });
  const pluginPages = sitemapPlan({
    declarations: module.pageDeclarations,
    i18n:
      config.i18n === undefined
        ? undefined
        : {
            defaultLocale: config.i18n.defaultLocale,
            locales: config.i18n.locales,
            localize: (path: string, locale: string): string =>
              locale === config.i18n?.defaultLocale && !config.i18n.prefixDefaultLocale
                ? path
                : `/${locale}${path === "/" ? "" : path}`,
          },
    routes: pluginRoutes,
  }).paths.toSorted();
  return collectAppPluginOutputs({
    alias,
    config,
    endpoints: module.endpointList,
    feeds: [...feeds.keys()],
    health: module.health ?? null,
    pages: pluginPages,
    publicFiles,
    reservedPages: [...manifest.routes.map((route) => route.pattern), ...pwaReservedPaths(config)],
    root: ctx.root,
    workDir,
    writtenPaths: [],
  });
}

async function buildDevState(ctx: DevContext, changedFiles: string[] | null): Promise<DevState> {
  const prepared = await prepareDev(ctx, changedFiles);
  const rendered = await renderDev(ctx, prepared);
  const { alias, backendInputs, config, entries, i18n, vitePlugins, workDir } = prepared;
  const {
    buildModule,
    feeds,
    images,
    islandFiles,
    islandsAbs,
    manifest,
    module,
    publicFiles,
    serverDir,
  } = rendered;
  const clientIslands = clientIslandFiles(islandFiles, module.islandTriggers);
  const plan = clientLoaderPlan({
    config,
    declarations: module.pageDeclarations,
    islandCount: clientIslands.length,
    layoutDeclarations: module.layoutDeclarations,
    layouts: manifest.layouts,
    pageMessages: i18n.pageMessages,
    pages: manifest.routes,
  });
  const clientEntryDir = join(workDir, "internal", "client-entries");
  await rm(clientEntryDir, { force: true, recursive: true });
  await mkdir(clientEntryDir, { recursive: true });
  const pageEntryFiles = new Map<string, string>();
  for (const page of plan.pageFiles) {
    const route = plan.loader.routes.find((candidate) => candidate.pattern === page.pattern);
    const name = (route as { src: string }).src
      .replace(/^\/assets\/pages\//u, "")
      .replace(/\.js$/u, "");
    const entryPath = join(clientEntryDir, `page-${name}.ts`);
    await writeFile(
      entryPath,
      pageEntrySource(
        join(ctx.root, config.routesDir, page.file),
        page.layoutFiles.map((file) => join(ctx.root, config.routesDir, file)),
      ),
    );
    pageEntryFiles.set(page.pattern, entryPath);
  }
  const loaderRoutes = plan.loader.routes.map((route) => {
    const pageEntry = pageEntryFiles.get(route.pattern);
    return pageEntry === undefined
      ? route
      : { ...route, src: `/assets/pages/${route.src?.split("/").at(-1) as string}` };
  });
  await writeFile(
    join(workDir, "internal", "entry-client.tsx"),
    loaderEntrySource(entries.client, {
      i18n: plan.loader.i18n,
      imageManifestFile:
        Object.keys(images.manifest).length > 0 ? join(workDir, "images.ts") : undefined,
      lang: plan.loader.lang,
      mountIslands: clientIslands.length > 0,
      pageMessages: plan.loader.pageMessages,
      routes: loaderRoutes.length > 0 ? loaderRoutes : undefined,
      title: plan.loader.title,
    }),
  );
  ctx.assetsDir = join(workDir, "internal", "dev-assets");
  await rm(ctx.assetsDir, { force: true, recursive: true });
  await mkdir(ctx.assetsDir, { recursive: true });
  const declaredPlatform = module.declaredPlatform as {
    clientEnvKeys: string[];
    envKeys: string[];
  };
  ctx.clientEnvKeys.splice(0, ctx.clientEnvKeys.length, ...declaredPlatform.clientEnvKeys);
  ctx.envKeys.splice(0, ctx.envKeys.length, ...declaredPlatform.envKeys);
  const boundary = clientBoundaryOptions(
    {
      ...appClientBoundary(ctx.root, config, backendInputs),
      clientEnvKeys: ctx.clientEnvKeys,
      envKeys: ctx.envKeys,
    },
    alias,
  );
  const inputs: Record<string, string> = {};
  for (const file of clientIslands) {
    const entryPath = join(clientEntryDir, `island-${islandName(file)}.ts`);
    await writeFile(entryPath, islandEntrySource(join(islandsAbs, file)));
    inputs[`islands/${islandName(file)}`] = entryPath;
  }
  for (const [pattern, entryPath] of pageEntryFiles) {
    const route = plan.loader.routes.find((candidate) => candidate.pattern === pattern);
    const name = (route as { src: string }).src
      .replace(/^\/assets\/pages\//u, "")
      .replace(/\.js$/u, "");
    inputs[`pages/${name}`] = entryPath;
  }
  inputs.client = join(workDir, "internal", "entry-client.tsx");
  const clientCssFiles: string[] = [];
  const files = await bundleWithVite({
    alias,
    boundary,
    client: true,
    contentRuntimeFile: join(workDir, "internal", "content-runtime.ts"),
    entry: inputs,
    outDir: ctx.assetsDir,
    plugins: vitePlugins,
    root: ctx.root,
  });
  for (const file of files) {
    if (file.endsWith(".css")) {
      clientCssFiles.push(join(ctx.assetsDir, file));
    }
  }
  const serverCssFiles = (await scanFiles(serverDir))
    .filter((file) => file.endsWith(".css"))
    .map((file) => join(serverDir, file));
  const written: string[] = [];
  const stylesheets = await collectBuildStylesheets({
    clientCssFiles,
    outDir: join(workDir, "internal", "dev-assets"),
    outDirName: config.outDir,
    publicFiles,
    root: ctx.root,
    serverCssFiles,
    written,
  });
  if (stylesheets.length > 0) {
    const { rename: renameFile } = await import("node:fs/promises");
    await renameFile(
      join(ctx.assetsDir, "assets", "client.css"),
      join(ctx.assetsDir, "client.css"),
    );
    await rm(join(ctx.assetsDir, "assets"), { force: true, recursive: true });
  }
  const pluginOutputs = await devPluginOutputs(ctx, prepared, rendered);
  return {
    buildModule,
    config,
    feeds,
    hasError: manifest.errorFile !== null,
    hasNotfound: manifest.notfoundFile !== null,
    module,
    pagePatterns: manifest.routes.map((route) => route.pattern),
    pages: createRouter(
      manifest.routes.map((route) => ({ pattern: route.pattern, value: route.pattern })),
    ),
    pluginOutputs: new Map(pluginOutputs.map((output) => [output.path, output.content])),
    stylesheets,
  };
}

export async function buildPass(ctx: DevContext, notify?: boolean): Promise<void> {
  ctx.stats.building = true;
  try {
    const changed = ctx.changedFiles
      .splice(0)
      .map((file) => relative(ctx.root, file).split("\\").join("/"));
    const state = await buildDevState(ctx, notify === undefined ? null : changed);
    ctx.status = { state };
    ctx.stats.builds += 1;
    if (notify === true) {
      ctx.stats.broadcasts += 1;
      for (const client of ctx.clients) {
        client.write("data: reload\n\n");
      }
    }
  } catch (error) {
    ctx.status = { error: errorMessage(error) };
    ctx.stats.builds += 1;
    if (notify === true) {
      ctx.stats.broadcasts += 1;
      for (const client of ctx.clients) {
        client.write("data: reload\n\n");
      }
    }
    throw error;
  } finally {
    ctx.stats.building = false;
  }
}
