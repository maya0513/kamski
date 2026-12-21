import type { ServerResponse } from "node:http";
import type { ListenOptions, ServerHandle } from "@kamski-js/core/node";
import type { ViteDevServer } from "vite";
import type { KamskiConfig, ServerEntryModule } from "@kamski-js/frontend/internal/build";
import type { Router } from "@kamski-js/frontend/internal/dev";
import type { PreparePluginInfo } from "../build/prepare-plugins.ts";

export type { ServerHandle } from "@kamski-js/core/node";

export interface DevServerStats {
  broadcasts: number;
  building: boolean;
  builds: number;
  dirty: boolean;
  watchBatches: number;
  watchFailures: number;
}

export interface DevServer extends ServerHandle {
  stats: DevServerStats;
}

export type StartDevServerOptions = ListenOptions;

export interface DevState {
  buildModule: ServerEntryModule;
  config: KamskiConfig;
  module: ServerEntryModule;
  pages: Router<string>;
  hasNotfound: boolean;
  hasError: boolean;
  feeds: ReadonlyMap<string, string>;
  pluginOutputs?: ReadonlyMap<string, string> | undefined;
  stylesheets: readonly string[];
}

export interface DevContext {
  root: string;
  workDir: string;
  assetsDir: string;
  bundleFile: string;
  config: KamskiConfig;
  status: { state: DevState } | { error: string; stack?: string | undefined };
  stamp: number;
  clients: Set<ServerResponse>;
  vite: ViteDevServer | null;
  workersVariants: number;
  contentDirs: string[];
  pageCacheGeneration: string;
  vitePluginKey?: string | undefined;
  preparePlugins: PreparePluginInfo[];
  preparePrimed: boolean;
  changedFiles: string[];
  stats: DevServerStats;
}
