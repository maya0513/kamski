import type { ServerResponse } from "node:http";
import type { ListenOptions, ServerHandle } from "@kamski-js/backend/node";
import type { ViteDevServer } from "vite-plus";
import type { ServerEntryModule } from "../build/server-entry-module.ts";
import type { KamskiConfig } from "../config.ts";
import type { Router } from "../routing/router.ts";

export type { ServerHandle } from "@kamski-js/backend/node";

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
  config: KamskiConfig;
  module: ServerEntryModule;
  pages: Router<string>;
  hasNotfound: boolean;
  hasError: boolean;
  feeds: ReadonlyMap<string, string>;
}

export interface DevContext {
  root: string;
  workDir: string;
  assetsDir: string;
  bundleFile: string;
  config: KamskiConfig;
  status: { state: DevState } | { error: string };
  stamp: number;
  clients: Set<ServerResponse>;
  vite: ViteDevServer | null;
  workersVariants: number;
  contentDirs: string[];
  pageCacheGeneration: string;
  stats: DevServerStats;
}
