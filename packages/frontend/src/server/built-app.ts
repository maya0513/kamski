import { loadBuiltApp } from "./load-built-app.ts";
import type { KamskiConfig } from "../config.ts";
import { createRuntimeApp, type RuntimeApp } from "../routing/runtime.ts";
import { loadOgImageRenderer } from "./og-image-node.ts";

export interface BuiltRuntimeApp {
  config: KamskiConfig;
  runtimeApp: RuntimeApp;
}

export async function buildRuntimeApp(root: string): Promise<BuiltRuntimeApp> {
  const { config, entry, feedPaths, hasError, hasNotfound, pages, staticHeaderRules, stylesheets } =
    await loadBuiltApp(root);
  const ogImageRenderer = await loadOgImageRenderer(root, config);
  return {
    config,
    runtimeApp: createRuntimeApp({
      config,
      ogImageRenderer,
      entry,
      feedPaths,
      hasError,
      hasNotfound,
      pages,
      staticHeaderRules,
      stylesheets,
    }),
  };
}
