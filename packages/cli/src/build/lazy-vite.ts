import type { build as viteBuild, loadConfigFromFile as viteLoadConfig } from "vite-plus";

export interface ViteModule {
  build: typeof viteBuild;
  loadConfigFromFile: typeof viteLoadConfig;
}

let viteModulePromise: Promise<ViteModule> | null = null;

export async function loadVite(): Promise<ViteModule> {
  viteModulePromise ??= import("vite-plus");
  const loaded = await viteModulePromise;
  return loaded;
}
