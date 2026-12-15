import type { build as viteBuild, loadConfigFromFile as viteLoadConfig } from "vite";
import { lazy } from "./lazy.ts";

export interface ViteModule {
  build: typeof viteBuild;
  loadConfigFromFile: typeof viteLoadConfig;
}

export const loadVite = lazy(async (): Promise<ViteModule> => {
  const vite = await import("vite");
  return vite;
});
