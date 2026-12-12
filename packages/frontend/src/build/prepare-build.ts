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
import { generateClientModuleEarly } from "./client-module.ts";
import {
  frameworkAlias,
  frameworkBackendPaths,
  frameworkEntries,
  type FrameworkAlias,
  type FrameworkEntries,
} from "./framework-paths.ts";
import { generateImages, type GeneratedImages } from "./image-generation.ts";
import { loadVite } from "./lazy-vite.ts";
import { pageCacheModuleSource } from "./page-cache-source.ts";
import { buildServerBundle } from "./server-bundle.ts";
import { prepareWorkersVariants, type WorkersVariantPair } from "./workers-variants.ts";
import { writeFileWithDirs } from "./write-file.ts";
import { type KamskiConfig, resolveConfig } from "../config.ts";
import { buildRouteManifest, type RouteManifest } from "../routing/manifest.ts";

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
  variantPairs: WorkersVariantPair[];
  images: GeneratedImages;
  serverEntry: string;
  contentDirs: string[];
}

export async function prepareBuildInputs(args: {
  root: string;
  workDir: string;
  dev: boolean;
  includeOpenApi: boolean;
  onConfig?: ((config: KamskiConfig) => void) | undefined;
  onWorkersVariants?: ((count: number) => void) | undefined;
  beforeWorkDirWrites?: (() => Promise<void>) | undefined;
  pageCacheGeneration?: string | undefined;
}): Promise<PreparedBuildInputs> {
  const { root, workDir } = args;
  const config = await loadAppConfig(root);
  args.onConfig?.(config);
  const routesAbs = join(root, config.routesDir),
    islandsAbs = join(root, config.islandsDir),
    framework = frameworkEntries(),
    [routeFiles, backendInputs, feedsFiles, islandFiles] = await Promise.all([
      scanFiles(routesAbs),
      collectBackendInputs(root, config),
      scanFeedFiles(root, config),
      scanIslandFiles(islandsAbs),
    ]),
    manifest = buildRouteManifest(routeFiles);
  assertUniqueIslandNames(islandFiles);
  await assertIslandDefaultExports({ files: islandFiles, islandsAbs });
  await args.beforeWorkDirWrites?.();
  const alias = frameworkAlias(framework, backendInputs.backend);
  const { contentDirs } = await generateContentModule({
    alias: frameworkAlias(framework, backendInputs.backend ?? frameworkBackendPaths()),
    buildBundle: async (entry, bundleOutDir, bundleAlias) => {
      await buildServerBundle({ alias: bundleAlias, entry, outDir: bundleOutDir, root });
    },
    root,
    workDir,
  });
  const [variantPairs, images] = await Promise.all([
    prepareWorkersVariants({ config, root, workDir }),
    generateImages({
      config,
      frameworkInternal: framework.internal,
      manifestFile: join(workDir, "images.ts"),
      root,
      stagingDir: workDir,
    }),
    writeFileWithDirs(join(workDir, "page-cache.ts"), pageCacheModuleSource(framework.internal)),
    generateClientModuleEarly({
      buildBundle: async (entry, bundleOutDir) => {
        await buildServerBundle({ alias, entry, outDir: bundleOutDir, root });
      },
      endpointsAbsDir: backendInputs.endpointsAbsDir,
      endpointsFiles: backendInputs.endpointsFiles,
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
    pages: manifest.routes,
    root,
    workDir,
  });
  return {
    alias,
    backendInputs,
    config,
    framework,
    images,
    islandFiles,
    islandsAbs,
    contentDirs,
    manifest,
    serverEntry,
    variantPairs,
  };
}
