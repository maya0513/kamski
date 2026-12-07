import { existsSync } from "node:fs";
import { join } from "node:path";
import type { KamskiConfig } from "../config.ts";
import { scanFiles } from "./build.ts";

export function frameworkBackendPaths(here: string = join(import.meta.dirname, "..")): {
  dispatch: string;
  index: string;
  routeTable: string;
} | null {
  const candidates = [
    join(here, "..", "..", "backend"),
    join(here, "..", "..", "..", "@kamski-js", "backend"),
  ];
  for (const base of candidates) {
    if (existsSync(join(base, "src", "routing", "route-table.ts"))) {
      return {
        dispatch: join(base, "src", "endpoints", "dispatch.ts"),
        index: join(base, "src", "index.ts"),
        routeTable: join(base, "src", "routing", "route-table.ts"),
      };
    }
    if (existsSync(join(base, "dist", "routing", "route-table.js"))) {
      return {
        dispatch: join(base, "dist", "endpoints", "dispatch.js"),
        index: join(base, "dist", "index.js"),
        routeTable: join(base, "dist", "routing", "route-table.js"),
      };
    }
  }
  return null;
}

export async function collectBackendInputs(
  root: string,
  config: KamskiConfig,
  here?: string,
): Promise<{
  endpointsFiles: string[];
  endpointsAbsDir: string;
  backend: { dispatch: string; index: string; routeTable: string } | null;
  serverFile: string | null;
}> {
  const endpointsAbsDir = join(root, config.endpointsDir),
    scanned = await scanFiles(endpointsAbsDir),
    endpointsFiles = scanned.filter((file) => file.endsWith(".ts")),
    backend = endpointsFiles.length > 0 ? frameworkBackendPaths(here) : null;
  if (endpointsFiles.length > 0 && backend === null) {
    throw new Error(
      "endpoints require @kamski-js/backend, but the backend package could not be located",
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
