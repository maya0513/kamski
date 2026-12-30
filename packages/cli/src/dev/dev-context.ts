import type { ServerResponse } from "node:http";
import type { ResolvedKamskiConfig, ServerEntryModule } from "@kamski-js/frontend/internal";

export interface Router<T> {
  match(
    pathname: string,
  ): { params: Record<string, string | string[]>; pattern: string; value: T } | null;
}
import type { ViteDevServer } from "vite";
import type { PreparePluginInfo } from "../build/prepare-plugins.ts";

export interface DevStats {
  broadcasts: number;
  builds: number;
  building: boolean;
  dirty: boolean;
  watchBatches: number;
  watchFailures: number;
}

export interface DevState {
  buildModule: ServerEntryModule;
  config: ResolvedKamskiConfig;
  feeds: Map<string, string>;
  hasError: boolean;
  hasNotfound: boolean;
  module: ServerEntryModule;
  pagePatterns?: string[] | undefined;
  pages: Router<string> | null;
  pluginOutputs?: Map<string, string> | undefined;
  stylesheets: string[];
}

export type DevStatus = { error: string } | { state: DevState };

export interface DevContext {
  assetsDir: string;
  bundleFile: string;
  changedFiles: string[];
  clientEnvKeys: string[];
  clients: Set<ServerResponse>;
  envKeys: string[];
  config: ResolvedKamskiConfig;
  contentDirs: string[];
  pageCacheGeneration: string;
  preparePlugins: PreparePluginInfo[];
  preparePrimed: boolean;
  root: string;
  stamp: number;
  stats: DevStats;
  status: DevStatus;
  vite: ViteDevServer | null;
  vitePluginKey?: string | undefined;
  workDir: string;
  workersVariants: number;
}
