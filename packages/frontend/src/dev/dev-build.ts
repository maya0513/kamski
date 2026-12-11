import { readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertServerEntryModule, loadAppConfig } from "../build/build.ts";
import { frameworkAlias, frameworkEntries } from "../build/framework-paths.ts";
import {
  assertIslandDefaultExports,
  assertUniqueIslandNames,
  scanFeedFiles,
  scanFiles,
  scanIslandFiles,
} from "../build/build-helpers.ts";
import {
  bundleClientAssets,
  writeClientEntries,
  writeServerEntry,
} from "../build/build-outputs.ts";
import { generateClientModuleEarly } from "../build/client-module.ts";
import { collectBackendInputs } from "../build/backend-inputs.ts";
import { generateImages } from "../build/image-generation.ts";
import { pageCacheModuleSource } from "../build/page-cache-source.ts";
import { buildServerBundle, writeServerEntryTypes } from "../build/server-bundle.ts";
import { prepareWorkersVariants } from "../build/workers-variants.ts";
import type { KamskiConfig } from "../config.ts";
import { islandNameFromFile } from "../render/island.ts";
import { buildRouteManifest } from "../routing/manifest.ts";
import { createRouter } from "../routing/router.ts";
import type { DevContext, DevState } from "./dev-context.ts";
import { noteDevBroadcast } from "./dev-test-state.ts";

async function prepareVariantChecks(ctx: DevContext, config: KamskiConfig): Promise<void> {
  const pairs = await prepareWorkersVariants({ config, root: ctx.root, workDir: ctx.workDir });
  ctx.workersVariants = pairs.length;
}

export async function buildPass(ctx: DevContext, notify = true): Promise<void> {
  try {
    const config = await loadAppConfig(ctx.root);
    ctx.config = config;
    const routesAbs = join(ctx.root, config.routesDir),
      islandsAbs = join(ctx.root, config.islandsDir),
      manifest = buildRouteManifest(await scanFiles(routesAbs)),
      backendInputs = await collectBackendInputs(ctx.root, config),
      feedsFiles = await scanFeedFiles(ctx.root, config),
      islandFiles = await scanIslandFiles(islandsAbs);
    assertUniqueIslandNames(islandFiles);
    await assertIslandDefaultExports({ files: islandFiles, islandsAbs });
    await prepareVariantChecks(ctx, config);
    const framework = frameworkEntries();
    await writeFile(join(ctx.workDir, "page-cache.ts"), pageCacheModuleSource(framework.internal));
    await generateImages({
      config,
      frameworkInternal: framework.internal,
      manifestFile: join(ctx.workDir, "images.ts"),
      root: ctx.root,
      stagingDir: ctx.workDir,
    });
    const serverEntry = await writeServerEntry({
      backendInputs,
      config,
      dev: true,
      feedsFiles,
      framework,
      islandFiles,
      islandsAbs,
      manifest,
      openapi: null,
      pages: manifest.routes,
      root: ctx.root,
      workDir: ctx.workDir,
    });
    const expectedEntries = new Set(
        islandFiles.map((file) => `entry-island-${islandNameFromFile(file)}.tsx`),
      ),
      workDirFiles = await readdir(ctx.workDir);
    await Promise.all(
      workDirFiles
        .filter((file) => file.startsWith("entry-island-") && !expectedEntries.has(file))
        .map(async (file) => {
          await rm(join(ctx.workDir, file));
        }),
    );
    const entries = await writeClientEntries({
      frameworkClient: framework.client,
      islandFiles,
      islandsAbs,
      navigation: config.clientNavigation === true,
      workDir: ctx.workDir,
    });
    const alias = frameworkAlias(framework, backendInputs.backend?.index ?? null);
    await generateClientModuleEarly({
      buildBundle: async (entry, outDir) => {
        await buildServerBundle({ alias, entry, outDir, root: ctx.root });
      },
      endpointsAbsDir: backendInputs.endpointsAbsDir,
      endpointsFiles: backendInputs.endpointsFiles,
      workDir: ctx.workDir,
    });
    await buildServerBundle({
      alias,
      entry: serverEntry,
      outDir: join(ctx.workDir, "server"),
      root: ctx.root,
    });
    await writeServerEntryTypes({
      frameworkInternal: framework.internal,
      serverDir: join(ctx.workDir, "server"),
      workers: false,
    });
    ctx.stamp += 1;
    const mod = assertServerEntryModule(
      await import(`${pathToFileURL(ctx.bundleFile).href}?t=${ctx.stamp}`),
    );
    await mod.enumerateStaticPaths();
    const feedOutputs = await mod.renderFeeds();
    await bundleClientAssets({
      alias,
      entries,
      frameworkClient: framework.client,
      minify: false,
      outDir: ctx.assetsDir,
      root: ctx.root,
    });
    const state: DevState = {
      config,
      feeds: new Map(feedOutputs.map((feed) => [feed.path, feed.xml])),
      hasError: manifest.errorFile !== null,
      hasNotfound: manifest.notfoundFile !== null,
      module: mod,
      pages: createRouter(manifest.routes.map((r) => ({ pattern: r.pattern, value: r.pattern }))),
    };
    ctx.status = { state };
    if (notify) {
      broadcastReload(ctx);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.status = { error: message };
    console.error(`kamski dev: build failed: ${message}`);
  }
}

function broadcastReload(ctx: DevContext): void {
  noteDevBroadcast(ctx);
  for (const client of ctx.clients) {
    client.write("data: reload\n\n");
  }
}
