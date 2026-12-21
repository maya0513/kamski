import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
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
import { appClientBoundary, buildClientLoader, type ClientLoaderPlan } from "./client-assets.ts";
import { unusedVariantNotes } from "./workers-variants.ts";
import { buildServerBundlesForPhase } from "./server-bundle.ts";
import { serverBundleSizeNotesForWorkDir } from "./size-warnings.ts";
import type { SitemapPlan } from "./sitemap.ts";
import { writeAppPluginOutputs } from "./plugin-outputs.ts";
import type { vitePluginLoader } from "./vite-plugins.ts";
import type { FrameworkAlias } from "./framework-paths.ts";
import type { PreparedBuildInputs } from "./prepare-build.ts";
import { writeStaticHeadersFile } from "./headers-file.ts";
import { cronSchedulesOf, jobsQueueDeclarationOf } from "./entry-sources.ts";
import { cloudflareJobsDeclaration, writeCloudflareOutput } from "../server/cloudflare-files.ts";
import {
  assertNoPublicRuntimeCollisions,
  copyPublicFiles,
  partitionRendered,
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

export function sortedEndpoints(serverModule: ServerEntryModule): EndpointSummary[] {
  return serverModule.endpointList.toSorted((a, b) =>
    `${a.method} ${a.path}`.localeCompare(`${b.method} ${b.path}`),
  );
}

export function publicHeadersSource(args: {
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

export async function writeRenderedAndPublic(args: {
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

export async function writeExtrasAndPluginOutputs(args: {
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

export async function writeCloudflareAndManifest(args: {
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

export interface ServerBundlePhase {
  cssFiles: string[];
  usedModules: Set<string>;
  workersBundle: boolean;
}

export async function renderAndBuildClient(args: {
  bundle: ServerBundlePhase;
  clientFiles: string[];
  loadPlugins: ReturnType<typeof vitePluginLoader>;
  outDir: string;
  plan: ClientLoaderPlan;
  prepared: PreparedBuildInputs;
  root: string;
  serverModule: ServerEntryModule;
  workDir: string;
  written: string[];
}): Promise<{
  clientLoader: { cssFiles: string[]; loaderSrc: string | undefined };
  feedOutputs: FeedOutput[];
  notes: string[];
  routes: RenderedRoute[];
  serverCssFiles: string[];
  skipped: string[];
  workersBundle: boolean;
}> {
  const { prepared, root, workDir } = args,
    { alias, backendInputs, config, framework, islandsAbs, serverEntry, variantPairs } = prepared;
  const phaseArgs = { loadPlugins: args.loadPlugins, root, serverEntry, variantPairs, workDir };
  let { cssFiles: serverCssFiles, usedModules, workersBundle } = args.bundle;
  const [{ routes, skipped, notes, feedOutputs }, clientLoader] = await Promise.all([
    renderPagesAndFeeds(args.serverModule, config),
    buildClientLoader({
      alias,
      boundary: appClientBoundary(root, config, backendInputs),
      frameworkClient: framework.client,
      islandFiles: args.clientFiles,
      islandsAbs,
      loadPlugins: args.loadPlugins,
      loader: args.plan.loader,
      outDir: args.outDir,
      pageFiles: args.plan.pageFiles,
      root,
      routesAbs: join(root, config.routesDir),
      workDir,
      written: args.written,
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
    ...prepared.notes,
    ...unusedVariantNotes(variantPairs, usedModules),
    ...serverBundleSizeNotesForWorkDir(workDir, workersBundle),
  );
  return { clientLoader, feedOutputs, notes, routes, serverCssFiles, skipped, workersBundle };
}
