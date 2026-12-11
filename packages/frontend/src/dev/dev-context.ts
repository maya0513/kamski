import type { ServerResponse } from "node:http";
import type { ViteDevServer } from "vite-plus";
import type { ServerEntryModule } from "../build/build.ts";
import type { KamskiConfig } from "../config.ts";
import type { Router } from "../routing/router.ts";

export interface DevServer {
  port: number;
  close(): Promise<void>;
}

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
}
