import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildRouteManifest, type ServerEntryModule } from "@kamski-js/frontend/internal";
import { collectBackendInputs } from "../build/backend-inputs.ts";
import { assertIslandDefaultExports, openapiArg, scanFiles } from "../build/build-helpers.ts";
import { writeServerEntry } from "../build/build-outputs.ts";
import { generateClientModuleEarly } from "../build/client-module.ts";
import { generateContentModule } from "../build/content-collections.ts";
import { assertNoOrphanEndpointDeclarations } from "../build/endpoint-orphans.ts";
import { frameworkAlias, frameworkEntries } from "../build/framework-paths.ts";
import { routeTypesSource } from "../build/entry-sources.ts";
import { assertGeneratedImportsDeclared } from "../build/generated-imports.ts";
import { generateI18nModule } from "../build/i18n-messages.ts";
import { generateImages } from "../build/image-generation.ts";
import { pageCacheModuleSource } from "../build/page-cache-source.ts";
import { writeEnvModule } from "../build/env-module.ts";
import { writeTestingModule } from "../build/testing-module.ts";
import { loadAppConfig } from "../build/prepare-build.ts";
import { runPreparePlugins } from "../build/prepare-plugins.ts";
import { bundleWithVite, extractServerCss, makeBuildBundle } from "../build/server-bundle.ts";
import { loadVitePlugins, vitePluginDeclarationKey } from "../build/vite-plugins.ts";
import { prepareWorkersVariants } from "../build/workers-variants.ts";
import type { DevContext } from "./dev-context.ts";

function islandName(file: string): string {
  return (file.split("/").at(-1) as string).replace(/\.(?:tsx|ts|jsx|js)$/u, "");
}

export async function prepareDev(ctx: DevContext, changedFiles: string[] | null) {
  const config = await loadAppConfig(ctx.root, "development");
  const pluginKey = vitePluginDeclarationKey(config);
  if (ctx.vitePluginKey !== undefined && ctx.vitePluginKey !== pluginKey) {
    throw new Error("the vite plugin declaration changed: restart `kamski dev` to apply it");
  }
  ctx.vitePluginKey ??= pluginKey;
  ctx.config = config;
  const { workDir } = ctx;
  await mkdir(workDir, { recursive: true });
  await writeFile(join(workDir, "page-cache.ts"), pageCacheModuleSource());
  await writeEnvModule({ root: ctx.root, serverFile: config.serverFile, workDir });
  assertGeneratedImportsDeclared(ctx.root);
  const entries = frameworkEntries();
  const backendInputs = await collectBackendInputs(ctx.root, config);
  await writeTestingModule({
    hasClient: backendInputs.endpointsFiles.length > 0,
    root: ctx.root,
    workDir,
  });
  const alias = frameworkAlias(entries, backendInputs.backend);
  const vitePlugins = await loadVitePlugins({ alias, config, root: ctx.root, workDir });
  ctx.preparePlugins = await runPreparePlugins({
    alias,
    changedFiles: ctx.preparePrimed ? changedFiles : null,
    config,
    root: ctx.root,
    workDir,
  });
  ctx.preparePrimed = true;
  const buildBundle = makeBuildBundle({
    alias,
    contentRuntimeFile: join(workDir, "internal", "content-runtime.ts"),
    plugins: vitePlugins,
    root: ctx.root,
  });
  const i18n = await generateI18nModule({ buildBundle, config, root: ctx.root, workDir });
  const content = await generateContentModule({
    buildBundle,
    contentFile: config.contentFile,
    markdownFile: config.markdownFile,
    i18n:
      config.i18n === undefined
        ? undefined
        : {
            defaultLocale: config.i18n.defaultLocale,
            locales: config.i18n.locales,
            missingContent: config.i18n.missingContent,
          },
    preview: true,
    root: ctx.root,
    workDir,
  });
  ctx.contentDirs = content.contentDirs;
  if (backendInputs.endpointsFiles.length > 0) {
    await generateClientModuleEarly({
      buildBundle,
      endpointsAbsDir: backendInputs.endpointsAbsDir,
      endpointsFiles: backendInputs.endpointsFiles,
      validationMessages: i18n.validationMessages,
      workDir,
    });
  }
  await assertNoOrphanEndpointDeclarations({
    config,
    endpointsFiles: backendInputs.endpointsFiles,
    root: ctx.root,
  });
  return { alias, backendInputs, config, entries, i18n, vitePlugins, workDir };
}

export async function renderDev(ctx: DevContext, prepared: Awaited<ReturnType<typeof prepareDev>>) {
  const { alias, backendInputs, config, entries, i18n, vitePlugins, workDir } = prepared;
  const routeFiles = await scanFiles(join(ctx.root, config.routesDir));
  for (const file of routeFiles) {
    if (file.startsWith("api/")) {
      throw new Error(
        `routes/api is no longer supported: ${file}: move API routes to the endpoints directory as defineEndpoint() declarations`,
      );
    }
  }
  const manifest = buildRouteManifest(
    routeFiles,
    config.i18n === undefined
      ? undefined
      : { defaultLocale: config.i18n.defaultLocale, locales: config.i18n.locales },
  );
  await writeFile(
    join(workDir, "types.d.ts"),
    routeTypesSource({ i18n: config.i18n, pages: manifest.routes }),
  );
  const islandsAbs = join(ctx.root, config.islandsDir);
  const islandFiles = (await scanFiles(islandsAbs)).filter((file) =>
    /\.(?:tsx|ts|jsx|js)$/u.test(file),
  );
  const seen = new Map<string, string>();
  for (const file of islandFiles) {
    const name = islandName(file);
    if (seen.has(name)) {
      throw new Error(
        `duplicate island name "${name}": ${seen.get(name)} and ${file} both declare it`,
      );
    }
    seen.set(name, file);
  }
  await assertIslandDefaultExports({ files: islandFiles, islandsAbs });
  const feedsFiles = (await scanFiles(join(ctx.root, config.feedsDir))).filter((file) =>
    file.endsWith(".ts"),
  );
  const publicFiles = await scanFiles(join(ctx.root, config.publicDir));
  const imageStagingDir = join(workDir, "internal");
  await rm(join(imageStagingDir, "images"), { force: true, recursive: true });
  const images = await generateImages({
    config,
    frameworkInternal: entries.internalBuild,
    manifestFile: join(workDir, "images.ts"),
    root: ctx.root,
    stagingDir: imageStagingDir,
  });
  const variantPairs = await prepareWorkersVariants({ config, root: ctx.root, workDir });
  if (variantPairs.length > 0 && ctx.workersVariants === 0) {
    console.log(
      `${variantPairs.length} workers variant(s) found; dev always uses the default module graph`,
    );
  }
  ctx.workersVariants = variantPairs.length;
  ctx.pageCacheGeneration = randomUUID();
  const entryFile = await writeServerEntry({
    backendInputs,
    config,
    dev: true,
    feedsFiles,
    framework: { internal: entries.internal, markdown: entries.markdown },
    generation: ctx.pageCacheGeneration,
    islandFiles,
    islandsAbs,
    manifest,
    openapi: openapiArg(config),
    pageMessages: i18n.pageMessages,
    root: ctx.root,
    workDir,
  });
  await mkdir(join(workDir, "internal"), { recursive: true });
  await writeFile(join(workDir, "internal", "entry-server.tsx"), await readFile(entryFile, "utf8"));
  const serverDir = join(workDir, "internal", "server");
  await rm(serverDir, { force: true, recursive: true });
  await bundleWithVite({
    alias,
    contentRuntimeFile: join(workDir, "internal", "content-runtime.ts"),
    entry: entryFile,
    external: ["node:*"],
    outDir: serverDir,
    plugins: vitePlugins,
    root: ctx.root,
    ssr: true,
  });
  await extractServerCss({
    alias,
    contentRuntimeFile: join(workDir, "internal", "content-runtime.ts"),
    entry: entryFile,
    outDir: serverDir,
    plugins: vitePlugins,
    root: ctx.root,
  }).catch(() => {});
  ctx.bundleFile = join(serverDir, "entry-server.js");
  ctx.stamp += 1;
  const module = (await import(
    `${pathToFileURL(ctx.bundleFile).href}?t=${Date.now()}-${Math.random()}-${ctx.stamp}`
  )) as ServerEntryModule;
  const renderDir = join(workDir, "internal", "render-server");
  await rm(renderDir, { force: true, recursive: true });
  await bundleWithVite({
    alias,
    entry: entryFile,
    external: ["node:*"],
    outDir: renderDir,
    plugins: vitePlugins,
    root: ctx.root,
    ssr: true,
  });
  const buildModule = (await import(
    `${pathToFileURL(join(renderDir, "entry-server.js")).href}?t=${Date.now()}-${Math.random()}-${ctx.stamp}`
  )) as ServerEntryModule;
  const feedOutputs = await buildModule.renderFeeds(config);
  const feeds = new Map(feedOutputs.map((feed) => [feed.path, feed.xml]));
  return {
    buildModule,
    feeds,
    images,
    islandFiles,
    islandsAbs,
    manifest,
    module,
    publicFiles,
    serverDir,
  };
}
