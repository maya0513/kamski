import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { assertServerEntryModule } from "@kamski-js/frontend/internal/build";
import { clientIslandFiles, clientLoaderPlan } from "./client-assets.ts";
import { buildServerBundlesForPhase } from "./server-bundle.ts";
import { sitemapPlanForConfig } from "./sitemap.ts";
import { collectBuildStylesheets } from "./stylesheets.ts";
import { vitePluginLoader } from "./vite-plugins.ts";
import { prepareBuildInputs } from "./prepare-build.ts";
import { prepareWorkDir } from "../server/cloudflare-files.ts";
import { assertRequiredAssets, scanFiles, type EndpointSummary } from "./build-helpers.ts";
import {
  publicHeadersSource,
  renderAndBuildClient,
  sortedEndpoints,
  writeCloudflareAndManifest,
  writeExtrasAndPluginOutputs,
  writeRenderedAndPublic,
} from "./build-phases.ts";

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
  const { alias, config, images, islandFiles } = prepared;
  const { manifest, serverEntry, variantPairs } = prepared;
  const outDir = join(root, config.outDir),
    loadPlugins = vitePluginLoader({ alias, config, root, workDir }),
    publicFiles = await scanFiles(join(root, config.publicDir));
  await assertRequiredAssets({
    publicDir: config.publicDir,
    publicFiles,
    requiredAssets: config.requiredAssets,
    root,
  });
  const bundle = await buildServerBundlesForPhase(prepared, {
    loadPlugins,
    root,
    runtime: false,
    serverEntry,
    variantPairs,
    workDir,
  });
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
  const { clientLoader, feedOutputs, notes, routes, serverCssFiles, skipped, workersBundle } =
    await renderAndBuildClient({
      bundle,
      clientFiles,
      loadPlugins,
      outDir,
      plan,
      prepared,
      root,
      serverModule,
      workDir,
      written,
    });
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
