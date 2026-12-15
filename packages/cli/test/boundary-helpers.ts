import { assertClientImport, type ClientBoundaryOptions } from "../src/build/client-boundary.ts";

export const boundaryOptions: ClientBoundaryOptions = {
  contentFile: "kamski.content.ts",
  endpointsAbsDir: "/app/endpoints",
  root: "/app",
  serverAbsDir: "/app/server",
  serverFile: "/app/kamski.server.ts",
};

export function checkBoundaryImport(source: string, importer = "/app/routes/app.tsx"): void {
  assertClientImport({ importer, options: boundaryOptions, source });
}
