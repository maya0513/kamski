import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectBackendInputs } from "./backend-inputs.ts";
import { checkClientFreshness, type ClientFreshness } from "./client-module.ts";
import { frameworkAlias, frameworkBackendPaths, frameworkEntries } from "./framework-paths.ts";
import { loadAppConfig } from "./prepare-build.ts";
import { buildServerBundle } from "./server-bundle.ts";

export async function checkAppClient(root: string): Promise<ClientFreshness> {
  const config = await loadAppConfig(root),
    backendInputs = await collectBackendInputs(root, config),
    workDir = await mkdtemp(join(tmpdir(), "kamski-check-"));
  try {
    const alias = frameworkAlias(
      frameworkEntries(),
      backendInputs.backend ?? frameworkBackendPaths(),
    );
    return await checkClientFreshness({
      buildBundle: async (entry, bundleOutDir) => {
        await buildServerBundle({ alias, entry, outDir: bundleOutDir, root });
      },
      clientFile: join(root, ".kamski", "client.ts"),
      endpointsAbsDir: backendInputs.endpointsAbsDir,
      endpointsFiles: backendInputs.endpointsFiles,
      workDir,
    });
  } finally {
    await rm(workDir, { force: true, recursive: true });
  }
}
