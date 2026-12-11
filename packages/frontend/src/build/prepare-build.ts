import { existsSync } from "node:fs";
import { writeFile } from "node:fs/promises";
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
import { generateClientModuleEarly } from "./client-module.ts";
import {
  frameworkAlias,
  frameworkEntries,
  type FrameworkAlias,
  type FrameworkEntries,
} from "./framework-paths.ts";
import { generateImages, type GeneratedImages } from "./image-generation.ts";
import { loadVite } from "./lazy-vite.ts";
import { pageCacheModuleSource } from "./page-cache-source.ts";
import { buildServerBundle } from "./server-bundle.ts";
import { prepareWorkersVariants, type WorkersVariantPair } from "./workers-variants.ts";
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
}

export async function prepareBuildInputs(args: {
  root: string;
  workDir: string;
  dev: boolean;
  includeOpenApi: boolean;
  onConfig?: ((config: KamskiConfig) => void) | undefined;
  onWorkersVariants?: ((count: number) => void) | undefined;
  beforeWorkDirWrites?: (() => Promise<void>) | undefined;
}): Promise<PreparedBuildInputs> {
  const { root, workDir } = args;
  const config = await loadAppConfig(root);
  args.onConfig?.(config);
  const routesAbs = join(root, config.routesDir),
    islandsAbs = join(root, config.islandsDir),
    framework = frameworkEntries(),
    routeFiles = await scanFiles(routesAbs),
    manifest = buildRouteManifest(routeFiles),
    backendInputs = await collectBackendInputs(root, config),
    feedsFiles = await scanFeedFiles(root, config),
    islandFiles = await scanIslandFiles(islandsAbs);
  assertUniqueIslandNames(islandFiles);
  await assertIslandDefaultExports({ files: islandFiles, islandsAbs });
  await args.beforeWorkDirWrites?.();
  const variantPairs = await prepareWorkersVariants({ config, root, workDir });
  args.onWorkersVariants?.(variantPairs.length);
  await writeFile(join(workDir, "page-cache.ts"), pageCacheModuleSource(framework.internal));
  const images = await generateImages({
    config,
    frameworkInternal: framework.internal,
    manifestFile: join(workDir, "images.ts"),
    root,
    stagingDir: workDir,
  });
  const alias = frameworkAlias(framework, backendInputs.backend?.index ?? null);
  await generateClientModuleEarly({
    buildBundle: async (entry, bundleOutDir) => {
      await buildServerBundle({ alias, entry, outDir: bundleOutDir, root });
    },
    endpointsAbsDir: backendInputs.endpointsAbsDir,
    endpointsFiles: backendInputs.endpointsFiles,
    workDir,
  });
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
    manifest,
    serverEntry,
    variantPairs,
  };
}
