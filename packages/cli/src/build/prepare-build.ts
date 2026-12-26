import { existsSync } from "node:fs";
import { join } from "node:path";
import { collectBackendInputs, type BackendInputs } from "./backend-inputs.ts";
import {
  assertIslandDefaultExports,
  assertUniqueIslandNames,
  openapiArg,
  scanFeedFiles,
  scanFiles,
  scanIslandFiles,
} from "./build-helpers.ts";
import { writeServerEntry } from "./build-outputs.ts";
import { generateContentModule } from "./content-collections.ts";
import { generateI18nModule, type GeneratedPageMessages } from "./i18n-messages.ts";
import { generateClientModuleEarly } from "./client-module.ts";
import {
  frameworkAlias,
  frameworkBackendPaths,
  frameworkEntries,
  type FrameworkAlias,
  type FrameworkEntries,
} from "./framework-paths.ts";
import { assertNoOrphanEndpointDeclarations } from "./endpoint-orphans.ts";
import { assertGeneratedImportsDeclared } from "./generated-imports.ts";
import { generateImages, type GeneratedImages } from "./image-generation.ts";
import { loadVite } from "./lazy-vite.ts";
import { pageCacheModuleSource } from "./page-cache-source.ts";
import { runPreparePlugins, type PreparePluginInfo } from "./prepare-plugins.ts";
import { createDiscoveryBundleBuilder } from "./server-bundle.ts";
import { prepareWorkersVariants, type WorkersVariantPair } from "./workers-variants.ts";
import { writeFileWithDirs } from "@kamski-js/core/node";
import {
  buildRouteManifest,
  type KamskiConfig,
  resolveConfig,
  type RouteManifest,
} from "@kamski-js/frontend/internal/build";

export async function loadAppConfig(root: string): Promise<KamskiConfig> {
  const configFile = join(root, "kamski.config.ts");
  if (!existsSync(configFile)) {
    return resolveConfig();
  }
  const { loadConfigFromFile } = await loadVite();
  const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, configFile);
  const { config } = loaded as { config: Partial<KamskiConfig> };
  return resolveConfig(config);
}

export interface PreparedBuildInputs {
  config: KamskiConfig;
  manifest: RouteManifest;
  backendInputs: BackendInputs;
  islandFiles: string[];
  islandsAbs: string;
  framework: FrameworkEntries;
  alias: FrameworkAlias[];
  serverAlias: FrameworkAlias[];
  variantPairs: WorkersVariantPair[];
  images: GeneratedImages;
  serverEntry: string;
  buildOnlyCollections: string[];
  contentDirs: string[];
  notes: string[];
  pageMessages?: GeneratedPageMessages | undefined;
}

export async function prepareBuildInputs(args: {
  root: string;
  workDir: string;
  dev: boolean;
  includeOpenApi: boolean;
  onConfig?: ((config: KamskiConfig) => void) | undefined;
  onPreparePlugins?: ((plugins: PreparePluginInfo[]) => void) | undefined;
  prepareChangedFiles?: readonly string[] | null | undefined;
  onWorkersVariants?: ((count: number) => void) | undefined;
  beforeWorkDirWrites?: (() => Promise<void>) | undefined;
  pageCacheGeneration?: string | undefined;
}): Promise<PreparedBuildInputs> {
  const { root, workDir } = args;
  assertGeneratedImportsDeclared(root);
  const config = await loadAppConfig(root);
  args.onConfig?.(config);
  const preparePlugins = await runPreparePlugins({
    alias: frameworkAlias(frameworkEntries(), null),
    changedFiles: args.prepareChangedFiles ?? null,
    config,
    root,
    workDir,
  });
  args.onPreparePlugins?.(preparePlugins);
  const routesAbs = join(root, config.routesDir),
    islandsAbs = join(root, config.islandsDir),
    framework = frameworkEntries(),
    [routeFiles, backendInputs, feedsFiles, islandFiles] = await Promise.all([
      scanFiles(routesAbs),
      collectBackendInputs(root, config),
      scanFeedFiles(root, config),
      scanIslandFiles(islandsAbs),
    ]),
    manifest = buildRouteManifest(routeFiles, config.i18n);
  if (config.i18n !== undefined) {
    for (const route of manifest.routes) {
      const first = route.pattern.split("/").find((segment) => segment !== "");
      if (
        first !== undefined &&
        config.i18n.locales.some((locale) => locale.toLowerCase() === first.toLowerCase())
      ) {
        throw new Error(
          `kamski i18n: route ${route.pattern} (${route.file}) starts with the locale segment ${JSON.stringify(first)}, which is reserved for locale prefixes`,
        );
      }
    }
  }
  const conventionFiles: [string, string, readonly string[]][] = [
    [config.routesDir, "routes", routeFiles],
    [config.islandsDir, "islands", islandFiles],
    [config.endpointsDir, "endpoints", backendInputs.endpointsFiles],
    [config.feedsDir, "feeds", feedsFiles],
  ];
  for (const [dir, label, files] of conventionFiles) {
    for (const file of files) {
      if (/\.server\.(?:ts|tsx|js|jsx)$/u.test(file)) {
        throw new Error(
          `server-only module "${dir}/${file}" is inside the ${label} directory ("${dir}"), where the framework assigns meaning to file names: move the module outside that directory and import it from there`,
        );
      }
    }
  }
  await assertNoOrphanEndpointDeclarations({
    config,
    endpointsFiles: backendInputs.endpointsFiles,
    root,
  });
  assertUniqueIslandNames(islandFiles);
  await assertIslandDefaultExports({ files: islandFiles, islandsAbs });
  await args.beforeWorkDirWrites?.();
  const backend = backendInputs.backend ?? frameworkBackendPaths();
  const alias = frameworkAlias(framework, backend);
  const serverAlias = frameworkAlias(framework, backend, framework.serverClient);
  const buildBundle = createDiscoveryBundleBuilder({ alias: serverAlias, root });
  const [
    { buildOnly: buildOnlyCollections, contentDirs, notes: contentNotes },
    { notes: i18nNotes, pageMessages, validationMessages },
  ] = await Promise.all([
    generateContentModule({
      contentFile: config.contentFile,
      preview: args.dev || process.env.KAMSKI_PREVIEW === "1",
      buildBundle,
      i18n: config.i18n,
      root,
      workDir,
    }),
    generateI18nModule({
      buildBundle,
      config,
      root,
      workDir,
    }),
  ]);
  const [variantPairs, images, , bodyNotes] = await Promise.all([
    prepareWorkersVariants({ config, root, workDir }),
    generateImages({
      config,
      frameworkInternal: framework.internal,
      manifestFile: join(workDir, "internal", "images.ts"),
      root,
      stagingDir: join(workDir, "internal"),
    }),
    writeFileWithDirs(join(workDir, "page-cache.ts"), pageCacheModuleSource()),
    generateClientModuleEarly({
      buildBundle,
      endpointsAbsDir: backendInputs.endpointsAbsDir,
      endpointsFiles: backendInputs.endpointsFiles,
      maxBodyBytes: config.maxBodyBytes,
      validationMessages,
      workDir,
    }),
  ]);
  args.onWorkersVariants?.(variantPairs.length);
  const serverEntry = await writeServerEntry({
    backendInputs,
    config,
    dev: args.dev,
    feedsFiles,
    framework,
    islandFiles,
    islandsAbs,
    manifest,
    openapi: args.includeOpenApi ? openapiArg(config) : null,
    pageCacheGeneration: args.pageCacheGeneration,
    pageMessages,
    root,
    workDir,
  });
  return {
    alias,
    serverAlias,
    backendInputs,
    config,
    framework,
    images,
    islandFiles,
    islandsAbs,
    buildOnlyCollections,
    contentDirs,
    manifest,
    notes: [...contentNotes, ...i18nNotes, ...bodyNotes],
    pageMessages,
    serverEntry,
    variantPairs,
  };
}
