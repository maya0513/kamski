import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  assertServerEntryModule,
  parseHeadersFile,
  type FeedOutput,
  type KamskiConfig,
  type ServerEntryModule,
  staticContentSecurityPolicy,
  writeBuildManifest,
} from "@kamski-js/frontend/internal/build";
import { writeOutDirExtras, writeRenderedPages } from "./build-outputs.ts";
import { buildClientLoader, clientIslandFiles, clientLoaderPlan } from "./client-assets.ts";
import { unusedVariantNotes } from "./workers-variants.ts";
import { buildServerBundles } from "./server-bundle.ts";
import { sitemapPlanForConfig } from "./sitemap.ts";

import { prepareBuildInputs } from "./prepare-build.ts";

import { writeStaticHeadersFile } from "./headers-file.ts";
import { prepareWorkDir, writeCloudflareOutput } from "../server/cloudflare-files.ts";
import {
  assertNoPublicRuntimeCollisions,
  assertRequiredAssets,
  copyPublicFiles,
  partitionRendered,
  scanFiles,
  writeOpenApiDocument,
  type EndpointSummary,
} from "./build-helpers.ts";

async function renderPagesAndFeeds(
  serverModule: ServerEntryModule,
  config: KamskiConfig,
): Promise<{
  routes: ReturnType<typeof partitionRendered>["routes"];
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

async function publicHeadersSource(args: {
  config: KamskiConfig;
  pageDeclarations: ServerEntryModule["pageDeclarations"];
  publicFiles: string[];
  root: string;
}): Promise<string | null> {
  assertNoPublicRuntimeCollisions(args.publicFiles, args.pageDeclarations);
  await assertRequiredAssets({
    publicDir: args.config.publicDir,
    publicFiles: args.publicFiles,
    requiredAssets: args.config.requiredAssets,
    root: args.root,
  });
  return args.publicFiles.includes("_headers")
    ? readFile(join(args.root, args.config.publicDir, "_headers"), "utf8")
    : null;
}

async function writeRenderedAndPublic(args: {
  config: KamskiConfig;
  loaderSrc: string | undefined;
  outDir: string;
  publicFiles: string[];
  root: string;
  routes: Parameters<typeof writeRenderedPages>[0]["routes"];
  userHeadersSource: string | null;
  written: string[];
}): Promise<void> {
  await writeRenderedPages({
    config: args.config,
    loaderSrc: args.loaderSrc,
    outDir: args.outDir,
    root: args.root,
    routes: args.routes,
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
  written: string[];
  skipped: string[];
  endpoints: EndpointSummary[];
  feedPaths: string[];
  notes: string[];
  outDir: string;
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
    backendInputs,
    config,
    framework,
    images,
    islandFiles,
    islandsAbs,
    manifest,
    notes: prepareNotes,
    serverEntry,
    variantPairs,
  } = prepared;
  const outDir = join(root, config.outDir);
  const [{ usedModules, workersBundle }, publicFiles] = await Promise.all([
    buildServerBundles({
      alias: prepared.serverAlias,
      frameworkInternal: framework.internal,
      root,
      serverEntry,
      variantPairs,
      workDir,
    }),
    scanFiles(join(root, config.publicDir)),
  ]);
  const serverModuleImport: unknown = await import(
    pathToFileURL(join(workDir, "internal", "server", "entry-server.js")).href
  );
  const serverModule = assertServerEntryModule(serverModuleImport);
  const userHeadersSource = await publicHeadersSource({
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
  const [{ routes, skipped, notes, feedOutputs }, loaderSrc] = await Promise.all([
    renderPagesAndFeeds(serverModule, config),
    buildClientLoader({
      alias,
      boundary: {
        contentFile: config.contentFile,
        endpointsAbsDir: backendInputs.endpointsAbsDir,
        root,
        serverFile: backendInputs.serverFile,
      },
      frameworkClient: framework.client,
      islandFiles: clientFiles,
      islandsAbs,
      loader: plan.loader,
      outDir,
      pageFiles: plan.pageFiles,
      root,
      routesAbs: join(root, config.routesDir),
      workDir,
      written,
    }),
  ]);
  notes.push(...prepareNotes, ...unusedVariantNotes(variantPairs, usedModules));
  await writeRenderedAndPublic({
    config,
    loaderSrc,
    outDir,
    publicFiles,
    root,
    routes,
    userHeadersSource,
    written,
  });
  const sitemap = sitemapPlanForConfig({
    config,
    declarations: serverModule.pageDeclarations,
    routes,
  });
  await writeOutDirExtras({
    alternatesByPath: sitemap.alternatesByPath,
    feedOutputs,
    imageFiles: images.files,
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
      notes,
      outDir,
      root,
      written,
    });
  }
  const feedPaths = feedOutputs.map((feed) => feed.path),
    pagePatterns = manifest.routes.map((page) => page.pattern);
  await writeCloudflareOutput({
    assetsSourceDir: outDir,
    config,
    feedPaths,
    hasError: manifest.errorFile !== null,
    hasNotfound: manifest.notfoundFile !== null,
    pages: pagePatterns,
    root,
    stash: cloudflareStash,
    userHeadersSource,
    workDir,
    workersBundle,
  });
  await writeBuildManifest(root, {
    config,
    feedPaths,
    hasError: manifest.errorFile !== null,
    hasNotfound: manifest.notfoundFile !== null,
    pages: pagePatterns,
    staticHeaderRules: parseHeadersFile(userHeadersSource ?? ""),
  });
  return {
    endpoints: sortedEndpoints(serverModule),
    feedPaths,
    notes,
    outDir,
    skipped,
    written: written.toSorted(),
  };
}
