import { existsSync } from "node:fs";
import { join } from "node:path";
import { loadConfigFromFile } from "vite";
import {
  resolveConfig,
  type KamskiConfig,
  type ResolvedKamskiConfig,
} from "@kamski-js/frontend/internal";

export async function loadAppConfig(
  root: string,
  mode: "development" | "production" = "production",
): Promise<ResolvedKamskiConfig> {
  const configFile = join(root, "kamski.config.ts");
  if (!existsSync(configFile)) {
    return resolveConfig();
  }
  const loaded = await loadConfigFromFile(
    { command: mode === "production" ? "build" : "serve", mode },
    configFile,
    root,
  );
  return resolveConfig((loaded as unknown as { config: KamskiConfig }).config);
}
