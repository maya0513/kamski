import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { writeBuildManifest } from "./build-manifest.ts";
import { buildClientLoader, writeOutDirExtras, writeRenderedPages } from "./build-outputs.ts";
import { unusedVariantNotes } from "./workers-variants.ts";
import { loadBuiltApp } from "./load-built-app.ts";
import { buildServerBundles } from "./server-bundle.ts";
import { assertServerEntryModule, type ServerEntryModule } from "./server-entry-module.ts";
import { prepareBuildInputs } from "./prepare-build.ts";
import { writeStaticHeadersFile } from "./headers-file.ts";
import { prepareWorkDir, writeCloudflareOutput } from "../server/cloudflare-files.ts";
import type { KamskiConfig } from "../config.ts";
import { buildRouteManifest, type RouteManifest } from "../routing/manifest.ts";
import {
  assertNoPublicSsrCollisions,
  copyPublicFiles,
  partitionRendered,
  scanFiles,
  writeOpenApiDocument,
  type EndpointSummary,
} from "./build-helpers.ts";

export { scanFiles } from "./build-helpers.ts";
export { frameworkEntries } from "./framework-paths.ts";
export { loadAppConfig } from "./prepare-build.ts";
export { clientModuleSource } from "./client-module.ts";
export { islandEntrySource, loaderEntrySource, routeTypesSource } from "./entry-sources.ts";
export { serverEntrySource } from "./server-entry.ts";
export { assertServerEntryModule, type ServerEntryModule } from "./server-entry-module.ts";
export interface BuildResult {
  written: string[];
  skipped: string[];
  endpoints: EndpointSummary[];
  feedPaths: string[];
  notes: string[];
  outDir: string;
}

export interface BuiltApp {
  config: KamskiConfig;
  entry: ServerEntryModule;
  feedPaths: string[];
  manifest: RouteManifest;
}

export async function buildAndLoadApp(root: string): Promise<BuiltApp> {
  await buildApp(root);
  const { config, entry, feedPaths } = await loadBuiltApp(root),
    manifest = buildRouteManifest(await scanFiles(join(root, config.routesDir)));
  return { config, entry, feedPaths, manifest };
}

export async function buildApp(rootInput: string): Promise<BuildResult> {
  const root = resolve(rootInput),
    workDir = join(root, ".kamski");
  let cloudflareStash: string | null = null;
  const prepared = await prepareBuildInputs({
    beforeWorkDirWrites: async () => {
      cloudflareStash = await prepareWorkDir(workDir);
    },
    dev: false,
    includeOpenApi: true,
    root,
    workDir,
  });
  const {
    alias,
    config,
    framework,
    images,
    islandFiles,
    islandsAbs,
    manifest,
    serverEntry,
    variantPairs,
  } = prepared;
  const outDir = join(root, config.outDir),
    pages = manifest.routes;

  const { usedModules, workersBundle } = await buildServerBundles({
    alias,
    frameworkInternal: framework.internal,
    root,
    serverEntry,
    variantPairs,
    workDir,
  });
  const serverModuleImport: unknown = await import(
    pathToFileURL(join(workDir, "server", "entry-server.js")).href
  );
  const serverModule = assertServerEntryModule(serverModuleImport);
  assertNoPublicSsrCollisions(
    await scanFiles(join(root, config.publicDir)),
    serverModule.pageModes,
  );
  const { routes, skipped, notes } = partitionRendered(await serverModule.renderAll(config));
  notes.push(...unusedVariantNotes(variantPairs, usedModules));
  const feedOutputs = await serverModule.renderFeeds();

  const written: string[] = [];
  const navigation = config.clientNavigation === true;
  const loaderSrc = await buildClientLoader({
    alias,
    frameworkClient: framework.client,
    islandFiles,
    islandsAbs,
    navigation,
    outDir,
    root,
    workDir,
    written,
  });

  await writeRenderedPages({
    config,
    loaderSrc,
    navigation,
    outDir,
    root,
    routes,
    written,
  });
  await copyPublicFiles({ outDir, publicDir: config.publicDir, root, written });
  await writeStaticHeadersFile({ outDir, publicDir: config.publicDir, root, written });
  await writeOutDirExtras({
    feedOutputs,
    imageFiles: images.files,
    outDir,
    pagePaths: routes.map((route) => route.path),
    root,
    site: config.site,
    workDir,
    written,
  });
  await writeCloudflareOutput({
    config,
    feedPaths: feedOutputs.map((feed) => feed.path),
    hasError: manifest.errorFile !== null,
    hasNotfound: manifest.notfoundFile !== null,
    pages: pages.map((page) => page.pattern),
    root,
    stash: cloudflareStash,
    workDir,
    workersBundle,
  });
  if (config.openapi !== undefined) {
    await writeOpenApiDocument({
      document: serverModule.openApiDocument,
      file: config.openapi.file,
      notes,
      outDir,
      root,
      written,
    });
  }
  await writeBuildManifest(root, {
    config,
    feedPaths: feedOutputs.map((feed) => feed.path),
    hasError: manifest.errorFile !== null,
    hasNotfound: manifest.notfoundFile !== null,
    pages: pages.map((page) => page.pattern),
  });
  const endpoints = serverModule.endpointList.toSorted((a, b) =>
    `${a.method} ${a.path}`.localeCompare(`${b.method} ${b.path}`),
  );
  return {
    endpoints,
    feedPaths: feedOutputs.map((feed) => feed.path),
    notes,
    outDir,
    skipped,
    written: written.toSorted(),
  };
}
