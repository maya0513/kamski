import type { ResolvedKamskiConfig } from "../config.ts";
import type { OgImageRenderer } from "../render/og-png.ts";
import type { StaticHeaderRule } from "../routing/security-headers.ts";
import { loadBuiltApp } from "./load-built-app.ts";
import { loadOgImageRenderer } from "./og-image-node.ts";
import { createRuntimeApp, type RuntimeApp, type RuntimeEntry } from "../routing/runtime.ts";

export interface WorkerApp {
  config: ResolvedKamskiConfig;
  entry: RuntimeEntry;
  feedPaths?: readonly string[] | undefined;
  hasError: boolean;
  hasNotfound: boolean;
  loaderSrc?: string | undefined;
  ogImageRenderer?: OgImageRenderer | undefined;
  pages: readonly string[];
  runtimeApp?: RuntimeApp | undefined;
  staticHeaderRules?: readonly StaticHeaderRule[] | undefined;
  stylesheets?: readonly string[] | undefined;
}

export async function buildRuntimeApp(
  root: string,
): Promise<WorkerApp & { runtimeApp: RuntimeApp }> {
  const built = await loadBuiltApp(root),
    ogImageRenderer = await loadOgImageRenderer(root, built.config);
  return {
    runtimeApp: createRuntimeApp({
      config: built.config,
      entry: built.entry,
      feedPaths: built.feedPaths,
      hasError: built.hasError,
      hasNotfound: built.hasNotfound,
      ogImageRenderer,
      pages: built.pages,
      stylesheets: built.stylesheets,
    }),
    config: built.config,
    entry: built.entry,
    feedPaths: built.feedPaths,
    hasError: built.hasError,
    hasNotfound: built.hasNotfound,
    ogImageRenderer,
    pages: built.pages,
    staticHeaderRules: built.staticHeaderRules,
    stylesheets: built.stylesheets,
  };
}
