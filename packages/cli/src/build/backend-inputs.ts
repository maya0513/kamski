import { existsSync } from "node:fs";
import { join } from "node:path";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import { frameworkBackendPaths, type BackendPaths } from "./framework-paths.ts";
import { scanFilesRecursive } from "./shared.ts";

export interface BackendInputs {
  backend: BackendPaths | null;
  endpointsAbsDir: string;
  endpointsFiles: string[];
  serverFile: string | null;
}

export async function collectBackendInputs(
  root: string,
  config: ResolvedKamskiConfig,
  start: string = import.meta.dirname,
): Promise<BackendInputs> {
  const endpointsFiles = (await scanFilesRecursive(join(root, config.endpointsDir))).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".d.ts") && !file.endsWith(".test.ts"),
  );
  const serverCandidate = join(root, config.serverFile);
  const serverFile = existsSync(serverCandidate) ? serverCandidate : null;
  let backend: BackendPaths | null = null;
  if (endpointsFiles.length > 0) {
    backend = frameworkBackendPaths(start);
    if (backend === null) {
      throw new Error(
        "the app declares endpoints and @kamski-js/backend is not installed: install @kamski-js/backend or remove the endpoints",
      );
    }
  }
  return { backend, endpointsAbsDir: join(root, config.endpointsDir), endpointsFiles, serverFile };
}
