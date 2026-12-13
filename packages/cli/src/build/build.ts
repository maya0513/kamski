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
import {
  buildClientLoader,
  clientIslandFiles,
  writeOutDirExtras,
  writeRenderedPages,
} from "./build-outputs.ts";
import { unusedVariantNotes } from "./workers-variants.ts";
import { buildServerBundles } from "./server-bundle.ts";

import { prepareBuildInputs } from "./prepare-build.ts";

import { writeStaticHeadersFile } from "./headers-file.ts";
import { prepareWorkDir, writeCloudflareOutput } from "../server/cloudflare-files.ts";
import {
  assertNoPublicSsrCollisions,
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
  const outDir = join(root, config.outDir),
    pages = manifest.routes;

  const [{ usedModules, workersBundle }, publicFiles] = await Promise.all([
    buildServerBundles({
      alias,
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
  assertNoPublicSsrCollisions(publicFiles, serverModule.pageModes);
  await assertRequiredAssets({
    publicDir: config.publicDir,
    publicFiles,
    requiredAssets: config.requiredAssets,
    root,
  });
  const userHeadersSource = publicFiles.includes("_headers")
    ? await readFile(join(root, config.publicDir, "_headers"), "utf8")
    : null;

  const written: string[] = [];
  const navigation = config.clientNavigation === true;
  const [{ routes, skipped, notes, feedOutputs }, loaderSrc] = await Promise.all([
    renderPagesAndFeeds(serverModule, config),
    buildClientLoader({
      alias,
      frameworkClient: framework.client,
      islandFiles: clientIslandFiles(islandFiles, serverModule.islandTriggers),
      islandsAbs,
      navigation,
      outDir,
      root,
      workDir,
      written,
    }),
  ]);
  notes.push(...prepareNotes, ...unusedVariantNotes(variantPairs, usedModules));

  await writeRenderedPages({
    config,
    loaderSrc,
    navigation,
    outDir,
    root,
    routes,
    written,
  });
  await Promise.all([
    copyPublicFiles({ files: publicFiles, outDir, publicDir: config.publicDir, root, written }),
    writeStaticHeadersFile({
      csp: staticContentSecurityPolicy(config.csp),
      outDir,
      root,
      userSource: userHeadersSource,
      written,
    }),
  ]);
  await writeOutDirExtras({
    alternatesByPath: new Map(
      routes.flatMap((route) =>
        route.alternates === undefined ? [] : [[route.path, route.alternates] as const],
      ),
    ),
    feedOutputs,
    imageFiles: images.files,
    outDir,
    pagePaths: routes.map((route) => route.path),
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
    pagePatterns = pages.map((page) => page.pattern);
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
