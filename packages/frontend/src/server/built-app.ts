import { loadBuiltApp } from "./load-built-app.ts";
import type { KamskiConfig } from "../config.ts";
import { createRuntimeApp, type RuntimeApp } from "../routing/runtime.ts";

export interface BuiltRuntimeApp {
  config: KamskiConfig;
  runtimeApp: RuntimeApp;
}

export async function buildRuntimeApp(root: string): Promise<BuiltRuntimeApp> {
  const { config, entry, feedPaths, hasError, hasNotfound, pages, staticHeaderRules } =
    await loadBuiltApp(root);
  return {
    config,
    runtimeApp: createRuntimeApp({
      config,
      entry,
      feedPaths,
      hasError,
      hasNotfound,
      pages,
      staticHeaderRules,
    }),
  };
}
