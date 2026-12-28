import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { collectBackendInputs } from "./backend-inputs.ts";
import { checkClientFreshness } from "./client-module.ts";
import { frameworkAlias, frameworkDir, frameworkEntries } from "./framework-paths.ts";
import { generateI18nModule } from "./i18n-messages.ts";
import { loadAppConfig } from "./prepare-build.ts";
import { makeBuildBundle } from "./server-bundle.ts";

export async function checkAppClient(root: string): Promise<{ fresh: boolean; message: string }> {
  const config = await loadAppConfig(root);
  const workDir = join(root, ".kamski");
  await mkdir(workDir, { recursive: true });
  const backendInputs = await collectBackendInputs(root, config);
  const alias = frameworkAlias(frameworkEntries(frameworkDir()), backendInputs.backend);
  const buildBundle = makeBuildBundle({
    alias,
    contentRuntimeFile: join(workDir, "internal", "content-runtime.ts"),
    root,
  });
  const i18n = await generateI18nModule({ buildBundle, config, root, workDir });
  return checkClientFreshness({
    buildBundle,
    clientFile: join(workDir, "client.ts"),
    endpointsAbsDir: backendInputs.endpointsAbsDir,
    endpointsFiles: backendInputs.endpointsFiles,
    validationMessages: i18n.validationMessages,
    workDir,
  });
}
