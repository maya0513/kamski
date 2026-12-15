import { existsSync } from "node:fs";
import { join } from "node:path";
import type { KamskiConfig } from "@kamski-js/frontend/internal/build";
import { scanFiles } from "./build-helpers.ts";
import { frameworkBackendPaths, type FrameworkBackendPaths } from "./framework-paths.ts";

export interface BackendInputs {
  endpointsFiles: string[];
  endpointsAbsDir: string;
  backend: FrameworkBackendPaths | null;
  serverFile: string | null;
}

export async function collectBackendInputs(
  root: string,
  config: KamskiConfig,
  here?: string,
): Promise<BackendInputs> {
  const endpointsAbsDir = join(root, config.endpointsDir),
    scanned = await scanFiles(endpointsAbsDir),
    endpointsFiles = scanned.filter((file) => file.endsWith(".ts")),
    backend = endpointsFiles.length > 0 ? frameworkBackendPaths(here) : null;
  if (endpointsFiles.length > 0 && backend === null) {
    throw new Error(
      "the app declares endpoints and @kamski-js/backend is not installed: install @kamski-js/backend, or remove the endpoints directory",
    );
  }
  const serverFilePath = join(root, config.serverFile);
  return {
    backend,
    endpointsAbsDir,
    endpointsFiles,
    serverFile: existsSync(serverFilePath) ? serverFilePath : null,
  };
}
