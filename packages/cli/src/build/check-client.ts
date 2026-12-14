import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectBackendInputs } from "./backend-inputs.ts";
import { checkClientFreshness, type ClientFreshness } from "./client-module.ts";
import { frameworkAlias, frameworkBackendPaths, frameworkEntries } from "./framework-paths.ts";
import { assertGeneratedImportsDeclared } from "./generated-imports.ts";
import { collectDictionaries, validationMessagesFromDictionaries } from "./i18n-messages.ts";
import { loadAppConfig } from "./prepare-build.ts";
import { buildServerBundle } from "./server-bundle.ts";

export async function checkAppClient(root: string): Promise<ClientFreshness> {
  assertGeneratedImportsDeclared(root);
  const config = await loadAppConfig(root),
    backendInputs = await collectBackendInputs(root, config),
    workDir = await mkdtemp(join(tmpdir(), "kamski-check-"));
  try {
    const framework = frameworkEntries();
    const alias = frameworkAlias(
      framework,
      backendInputs.backend ?? frameworkBackendPaths(),
      framework.serverClient,
    );
    const buildBundle = async (entry: string, bundleOutDir: string): Promise<void> => {
      await buildServerBundle({ alias, entry, outDir: bundleOutDir, root });
    };
    const validationMessages =
      config.i18n === undefined
        ? undefined
        : validationMessagesFromDictionaries({
            config: config.i18n,
            dictionaries: await collectDictionaries({
              alias,
              buildBundle,
              config: config.i18n,
              root,
              workDir,
            }),
          });
    return await checkClientFreshness({
      buildBundle,
      validationMessages,
      clientFile: join(root, ".kamski", "client.ts"),
      endpointsAbsDir: backendInputs.endpointsAbsDir,
      endpointsFiles: backendInputs.endpointsFiles,
      workDir,
    });
  } finally {
    await rm(workDir, { force: true, recursive: true });
  }
}
