import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  assertServerEntryModule,
  parseHeadersFile,
  type FeedOutput,
  type KamskiConfig,
  type RouteManifest,
  type ServerEntryModule,
  staticContentSecurityPolicy,
  writeBuildManifest,
} from "@kamski-js/frontend/internal/build";
import { writeOutDirExtras, writeRenderedPages } from "./build-outputs.ts";
import { pwaReservedPaths, writePwaFiles } from "./pwa-output.ts";
import {
  appClientBoundary,
  buildClientLoader,
  clientIslandFiles,
  clientLoaderPlan,
} from "./client-assets.ts";
import { unusedVariantNotes } from "./workers-variants.ts";
import { buildServerBundlesForPhase } from "./server-bundle.ts";
import { serverBundleSizeNotesForWorkDir } from "./size-warnings.ts";
import { sitemapPlanForConfig, type SitemapPlan } from "./sitemap.ts";
import { collectBuildStylesheets } from "./stylesheets.ts";
import { vitePluginLoader } from "./vite-plugins.ts";
import { writeAppPluginOutputs } from "./plugin-outputs.ts";

import type { FrameworkAlias } from "./framework-paths.ts";
import { prepareBuildInputs } from "./prepare-build.ts";

import { writeStaticHeadersFile } from "./headers-file.ts";
import { cronSchedulesOf, jobsQueueDeclarationOf } from "./entry-sources.ts";
import {
  cloudflareJobsDeclaration,
  prepareWorkDir,
  writeCloudflareOutput,
} from "../server/cloudflare-files.ts";
import {
  assertNoPublicRuntimeCollisions,
  assertRequiredAssets,
  copyPublicFiles,
  partitionRendered,
  scanFiles,
  writeOpenApiDocument,
  type EndpointSummary,
  type RenderedRoute,
} from "./build-helpers.ts";

async function renderPagesAndFeeds(
  serverModule: ServerEntryModule,
  config: KamskiConfig,
): Promise<{
  routes: RenderedRoute[];
  skipped: string[];
  notes: string[];
  feedOutputs: FeedOutput[];
}> {
  const rendered = partitionRendered(await serverModule.renderAll(config)),
    feedOutputs = await serverModule.renderFeeds(config);
  return { ...rendered, feedOutputs };
}

function sortedEndpoints(serverModule: ServerEntryModule): EndpointSummary[] {
  return serverModule.endpointList.toSorted((a, b) =>
    `${a.method} ${a.path}`.localeCompare(`${b.method} ${b.path}`),
  );
}

function publicHeadersSource(args: {
  config: KamskiConfig;
  pageDeclarations: ServerEntryModule["pageDeclarations"];
  publicFiles: string[];
  root: string;
}): string | null {
  assertNoPublicRuntimeCollisions(args.publicFiles, args.pageDeclarations);
  return args.publicFiles.includes("_headers")
    ? readFileSync(join(args.root, args.config.publicDir, "_headers"), "utf8")
    : null;
}

async function writeRenderedAndPublic(args: {
  config: KamskiConfig;
  loaderSrc: string | undefined;
  outDir: string;
  publicFiles: string[];
  root: string;
  routes: readonly RenderedRoute[];
  stylesheets: readonly string[];
  userHeadersSource: string | null;
  written: string[];
}): Promise<void> {
  await writeRenderedPages({
    config: args.config,
    loaderSrc: args.loaderSrc,
    outDir: args.outDir,
    publicFiles: args.publicFiles,
    root: args.root,
    routes: args.routes,
    stylesheets: args.stylesheets,
    written: args.written,
  });
  await Promise.all([
    copyPublicFiles({
      files: args.publicFiles,
      outDir: args.outDir,
      publicDir: args.config.publicDir,
      root: args.root,
      written: args.written,
    }),
    writeStaticHeadersFile({
      csp: staticContentSecurityPolicy(args.config.csp),
      outDir: args.outDir,
      root: args.root,
      userSource: args.userHeadersSource,
      written: args.written,
    }),
  ]);
}

export interface BuildResult {
  endpoints: EndpointSummary[];
  feedPaths: string[];
  notes: string[];
  outDir: string;
  pages: number;
  pluginPaths: string[];
  skipped: string[];
  written: string[];
}

async function writeExtrasAndPluginOutputs(args: {
  alias: FrameworkAlias[];
  config: KamskiConfig;
  feedOutputs: FeedOutput[];
  imageFiles: string[];
  manifest: RouteManifest;
  notes: string[];
  outDir: string;
  publicFiles: string[];
  root: string;
  serverModule: ServerEntryModule;
  sitemap: SitemapPlan;
  workDir: string;
  written: string[];
}): Promise<string[]> {
  const { config, feedOutputs, outDir, root, serverModule, sitemap, workDir, written } = args;
  await writeOutDirExtras({
    alternatesByPath: sitemap.alternatesByPath,
    feedOutputs,
    imageFiles: args.imageFiles,
    outDir,
    pagePaths: sitemap.paths,
    root,
    site: config.site,
    workDir,
    written,
  });
  if (config.openapi !== undefined) {
    await writeOpenApiDocument({
      document: serverModule.openApiDocument,
      file: config.openapi.file,
      notes: args.notes,
      outDir,
      root,
      written,
    });
  }
  const pluginPaths = await writeAppPluginOutputs({
    alias: args.alias,
    config,
    endpoints: serverModule.endpointList,
    feeds: feedOutputs.map((feed) => feed.path),
    health: serverModule.health,
    pages: sitemap.paths,
    publicFiles: args.publicFiles,
    reservedPages: [...sitemap.paths, ...args.manifest.routes.map((page) => page.pattern)],
    root,
    workDir,
    outDir,
    written,
    writtenPaths: [
      ...written
        .filter((file) => file.startsWith(`${config.outDir}/`))
        .map((file) => `/${file.slice(config.outDir.length + 1)}`),
      ...pwaReservedPaths(config),
    ],
  });
  await writePwaFiles({
    config,
    outDir,
    publicFiles: args.publicFiles,
    root,
    written,
  });
  return pluginPaths;
}

async function writeCloudflareAndManifest(args: {
  root: string;
  workDir: string;
  outDir: string;
  config: KamskiConfig;
  feedPaths: string[];
  pagePatterns: string[];
  hasError: boolean;
  hasNotfound: boolean;
  stash: string | null;
  stylesheets: readonly string[];
  userHeadersSource: string | null;
  workersBundle: boolean;
  jobs: ServerEntryModule["jobs"];
}): Promise<void> {
  const cloudflareJobs = await cloudflareJobsDeclaration({
    jobs: args.jobs,
    workDir: args.workDir,
    workersBundle: args.workersBundle,
  });
  await writeCloudflareOutput({
    assetsSourceDir: args.outDir,
    config: args.config,
    feedPaths: args.feedPaths,
    hasError: args.hasError,
    hasNotfound: args.hasNotfound,
    pages: args.pagePatterns,
    cronSchedules: cronSchedulesOf(cloudflareJobs),
    jobsQueue: jobsQueueDeclarationOf(cloudflareJobs),
    root: args.root,
    stash: args.stash,
    stylesheets: args.stylesheets,
    userHeadersSource: args.userHeadersSource,
    workDir: args.workDir,
    workersBundle: args.workersBundle,
  });
  await writeBuildManifest(args.root, {
    config: args.config,
    feedPaths: args.feedPaths,
    hasError: args.hasError,
    hasNotfound: args.hasNotfound,
    pages: args.pagePatterns,
    staticHeaderRules: parseHeadersFile(args.userHeadersSource ?? ""),
    stylesheets: [...args.stylesheets],
  });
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
  const { alias, backendInputs, config, framework, images, islandFiles, islandsAbs } = prepared;
  const { manifest, notes: prepareNotes, serverEntry, variantPairs } = prepared;
  const outDir = join(root, config.outDir),
    loadPlugins = vitePluginLoader({ alias, config, root, workDir }),
    publicFiles = await scanFiles(join(root, config.publicDir));
  await assertRequiredAssets({
    publicDir: config.publicDir,
    publicFiles,
    requiredAssets: config.requiredAssets,
    root,
  });
  const phaseArgs = { loadPlugins, root, serverEntry, variantPairs, workDir };
  let {
    cssFiles: serverCssFiles,
    usedModules,
    workersBundle,
  } = await buildServerBundlesForPhase(prepared, { ...phaseArgs, runtime: false });
  const serverModuleImport: unknown = await import(
    pathToFileURL(join(workDir, "internal", "server", "entry-server.js")).href
  );
  const serverModule = assertServerEntryModule(serverModuleImport);
  const userHeadersSource = publicHeadersSource({
    config,
    pageDeclarations: serverModule.pageDeclarations,
    publicFiles,
    root,
  });
  const written: string[] = [],
    clientFiles = clientIslandFiles(islandFiles, serverModule.islandTriggers),
    plan = clientLoaderPlan({
      islandCount: clientFiles.length,
      config,
      declarations: serverModule.pageDeclarations,
      layoutDeclarations: serverModule.layoutDeclarations,
      layouts: manifest.layouts,
      pageMessages: prepared.pageMessages,
      pages: manifest.routes,
    });
  const [{ routes, skipped, notes, feedOutputs }, clientLoader] = await Promise.all([
    renderPagesAndFeeds(serverModule, config),
    buildClientLoader({
      alias,
      boundary: appClientBoundary(root, config, backendInputs),
      frameworkClient: framework.client,
      islandFiles: clientFiles,
      islandsAbs,
      loadPlugins,
      loader: plan.loader,
      outDir,
      pageFiles: plan.pageFiles,
      root,
      routesAbs: join(root, config.routesDir),
      workDir,
      written,
    }),
  ]);
  if (prepared.buildOnlyCollections.length > 0) {
    ({
      cssFiles: serverCssFiles,
      usedModules,
      workersBundle,
    } = await buildServerBundlesForPhase(prepared, { ...phaseArgs, runtime: true }));
  }
  notes.push(
    ...prepareNotes,
    ...unusedVariantNotes(variantPairs, usedModules),
    ...serverBundleSizeNotesForWorkDir(workDir, workersBundle),
  );
  const stylesheets = await collectBuildStylesheets({
      clientCssFiles: clientLoader.cssFiles,
      outDir,
      outDirName: config.outDir,
      publicFiles,
      root,
      serverCssFiles,
      written,
    }),
    { loaderSrc } = clientLoader;
  await writeRenderedAndPublic({
    config,
    loaderSrc,
    outDir,
    publicFiles,
    root,
    routes,
    stylesheets,
    userHeadersSource,
    written,
  });
  const sitemap = sitemapPlanForConfig({
    config,
    declarations: serverModule.pageDeclarations,
    routes,
  });
  const pluginPaths = await writeExtrasAndPluginOutputs({
    alias,
    config,
    feedOutputs,
    imageFiles: images.files,
    manifest,
    notes,
    outDir,
    publicFiles,
    root,
    serverModule,
    sitemap,
    workDir,
    written,
  });
  const feedPaths = feedOutputs.map((feed) => feed.path),
    pagePatterns = manifest.routes.map((page) => page.pattern);
  await writeCloudflareAndManifest({
    config,
    feedPaths,
    hasError: manifest.errorFile !== null,
    hasNotfound: manifest.notfoundFile !== null,
    outDir,
    pagePatterns,
    root,
    stash: cloudflareStash,
    stylesheets,
    userHeadersSource,
    workDir,
    workersBundle,
    jobs: serverModule.jobs,
  });
  return {
    endpoints: sortedEndpoints(serverModule),
    pages: routes.length,
    feedPaths,
    notes,
    outDir,
    pluginPaths,
    skipped,
    written: written.toSorted(),
  };
}
