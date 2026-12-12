import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { writeBuildManifest } from "./build-manifest.ts";
import { buildClientLoader, writeOutDirExtras, writeRenderedPages } from "./build-outputs.ts";
import { unusedVariantNotes } from "./workers-variants.ts";
import { buildServerBundles } from "./server-bundle.ts";
import { assertServerEntryModule, type ServerEntryModule } from "./server-entry-module.ts";
import type { FeedOutput } from "./feed.ts";
import type { KamskiConfig } from "../config.ts";
import { prepareBuildInputs } from "./prepare-build.ts";
import { staticContentSecurityPolicy } from "../routing/csp.ts";
import { writeStaticHeadersFile } from "./headers-file.ts";
import { prepareWorkDir, writeCloudflareOutput } from "../server/cloudflare-files.ts";
import {
  assertNoPublicSsrCollisions,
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
    feedOutputs = await serverModule.renderFeeds();
  return { ...rendered, feedOutputs };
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
    pathToFileURL(join(workDir, "server", "entry-server.js")).href
  );
  const serverModule = assertServerEntryModule(serverModuleImport);
  assertNoPublicSsrCollisions(publicFiles, serverModule.pageModes);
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
      islandFiles,
      islandsAbs,
      navigation,
      outDir,
      root,
      workDir,
      written,
    }),
  ]);
  notes.push(...unusedVariantNotes(variantPairs, usedModules));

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
  await Promise.all([
    writeOutDirExtras({
      feedOutputs,
      imageFiles: images.files,
      outDir,
      pagePaths: routes.map((route) => route.path),
      root,
      site: config.site,
      workDir,
      written,
    }),
    writeCloudflareOutput({
      config,
      feedPaths: feedOutputs.map((feed) => feed.path),
      hasError: manifest.errorFile !== null,
      hasNotfound: manifest.notfoundFile !== null,
      pages: pages.map((page) => page.pattern),
      root,
      stash: cloudflareStash,
      workDir,
      workersBundle,
    }),
  ]);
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
