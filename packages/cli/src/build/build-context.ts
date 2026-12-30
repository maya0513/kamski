import type { buildRouteManifest, ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import type { clientIslandFiles, clientLoaderPlan } from "./client-assets.ts";
import type { collectBackendInputs } from "./backend-inputs.ts";
import type { BuildResult, partitionRendered } from "./build-helpers.ts";
import type { frameworkAlias, frameworkEntries } from "./framework-paths.ts";
import type { generateI18nModule } from "./i18n-messages.ts";
import type { generateImages } from "./image-generation.ts";
import type { loadVitePlugins } from "./vite-plugins.ts";
import type { prepareWorkersVariants } from "./workers-variants.ts";
import type { prepareWorkDir } from "../server/cloudflare-files.ts";

export interface ServerEntryLike {
  endpointList: BuildResult["endpoints"];
  health: { livenessPath: string; readinessPath: string } | null;
  islandTriggers: Record<string, string>;
  layoutDeclarations: Record<string, boolean>;
  declaredPlatform: {
    bindings: { kind: string; name: string }[];
    clientEnvKeys: string[];
    envKeys: string[];
  };
  jobs: unknown;
  openApiDocument: Record<string, unknown> | null;
  pageDeclarations: Record<
    string,
    { navigation?: string; render: string; sitemap?: boolean | readonly string[] }
  >;
  renderAll(config: ResolvedKamskiConfig): Promise<Record<string, unknown>[]>;
  renderFeeds(config: ResolvedKamskiConfig): Promise<{ path: string; xml: string }[]>;
}

export interface BuildContext {
  alias: ReturnType<typeof frameworkAlias>;
  backendInputs: Awaited<ReturnType<typeof collectBackendInputs>>;
  clientIslands: ReturnType<typeof clientIslandFiles>;
  config: ResolvedKamskiConfig;
  entries: ReturnType<typeof frameworkEntries>;
  entry: ServerEntryLike;
  i18n: Awaited<ReturnType<typeof generateI18nModule>>;
  images: Awaited<ReturnType<typeof generateImages>>;
  imageStagingDir: string;
  islandFiles: string[];
  islandsAbs: string;
  manifest: ReturnType<typeof buildRouteManifest>;
  notes: string[];
  outDir: string;
  partitioned: ReturnType<typeof partitionRendered>;
  plan: ReturnType<typeof clientLoaderPlan>;
  publicFiles: string[];
  renderEntry: ServerEntryLike;
  root: string;
  routes: Record<string, unknown>[];
  serverDir: string;
  stash: Awaited<ReturnType<typeof prepareWorkDir>>;
  variantPairs: Awaited<ReturnType<typeof prepareWorkersVariants>>;
  vitePlugins: Awaited<ReturnType<typeof loadVitePlugins>>;
  workDir: string;
  written: string[];
}
