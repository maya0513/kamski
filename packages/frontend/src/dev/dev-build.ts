import { readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build as viteBuild } from "vite-plus";
import { assertServerEntryModule, loadAppConfig } from "../build/build.ts";
import { frameworkAlias, frameworkEntries } from "../build/framework-paths.ts";
import {
  assertIslandDefaultExports,
  assertUniqueIslandNames,
  scanFeedFiles,
  scanFiles,
  scanIslandFiles,
} from "../build/build-helpers.ts";
import { writeServerEntry } from "../build/build-outputs.ts";
import { generateClientModuleEarly } from "../build/client-module.ts";
import { collectBackendInputs } from "../build/backend-inputs.ts";
import { generateImages } from "../build/image-generation.ts";
import { pageCacheModuleSource } from "../build/page-cache-source.ts";
import { baseViteOptions } from "../build/server-bundle.ts";
import {
  islandEntrySource,
  loaderEntrySource,
  serverEntryTypesSource,
} from "../build/server-entry.ts";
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
    const loaderEntry = join(ctx.workDir, "entry-client.tsx");
    await writeFile(
      loaderEntry,
      loaderEntrySource(framework.client, { navigation: config.clientNavigation === true }),
    );
    const islandInputs: Record<string, string> = {};
    await Promise.all(
      islandFiles.map(async (file) => {
        const name = islandNameFromFile(file),
          entry = join(ctx.workDir, `entry-island-${name}.tsx`);
        await writeFile(entry, islandEntrySource(join(islandsAbs, file)));
        islandInputs[`islands/${name}`] = entry;
      }),
    );
    const alias = frameworkAlias(framework, backendInputs.backend?.index ?? null);
    await generateClientModuleEarly({
      buildBundle: async (entry, outDir) => {
        await viteBuild({
          ...baseViteOptions(ctx.root, alias),
          build: { emptyOutDir: true, outDir, ssr: entry },
          ssr: { external: ["@preact/signals", "@preact/signals-core"] },
        });
      },
      endpointsAbsDir: backendInputs.endpointsAbsDir,
      endpointsFiles: backendInputs.endpointsFiles,
      workDir: ctx.workDir,
    });
    await viteBuild({
      ...baseViteOptions(ctx.root, alias),
      build: { emptyOutDir: true, outDir: join(ctx.workDir, "server"), ssr: serverEntry },
      ssr: { external: ["@preact/signals", "@preact/signals-core"] },
    });
    await writeFile(
      join(ctx.workDir, "server", "entry-server.d.ts"),
      serverEntryTypesSource(framework.internal),
    );
    ctx.stamp += 1;
    const mod = assertServerEntryModule(
      await import(`${pathToFileURL(ctx.bundleFile).href}?t=${ctx.stamp}`),
    );
    await mod.enumerateStaticPaths();
    const feedOutputs = await mod.renderFeeds();
    await viteBuild({
      ...baseViteOptions(ctx.root, alias),
      build: {
        emptyOutDir: true,
        lib: { entry: { client: loaderEntry, ...islandInputs }, formats: ["es"] },
        outDir: ctx.assetsDir,
        rolldownOptions: {
          output: { chunkFileNames: "shared-[hash].js", entryFileNames: "[name].js" },
        },
      },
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
