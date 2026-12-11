import { buildAndLoadApp } from "../build/build.ts";
import type { KamskiConfig } from "../config.ts";
import { createRuntimeApp, type RuntimeApp } from "../routing/runtime.ts";

export interface BuiltRuntimeApp {
  config: KamskiConfig;
  runtimeApp: RuntimeApp;
}

export async function buildRuntimeApp(root: string): Promise<BuiltRuntimeApp> {
  const { config, entry, manifest } = await buildAndLoadApp(root);
  return {
    config,
    runtimeApp: createRuntimeApp({
      config,
      entry,
      hasError: manifest.errorFile !== null,
      hasNotfound: manifest.notfoundFile !== null,
      pages: manifest.routes.map((route) => route.pattern),
    }),
  };
}
