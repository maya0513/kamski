import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertServerEntryModule } from "../build/build.ts";
import { bundleClientAssets, writeClientEntries } from "../build/build-outputs.ts";
import { prepareBuildInputs } from "../build/prepare-build.ts";
import { buildServerBundle, writeServerEntryTypes } from "../build/server-bundle.ts";
import { islandNameFromFile } from "../render/island.ts";
import { createRouter } from "../routing/router.ts";
import type { DevContext, DevState } from "./dev-context.ts";
import { noteDevBroadcast } from "./dev-test-state.ts";

export async function buildPass(ctx: DevContext, notify = true): Promise<void> {
  try {
    const prepared = await prepareBuildInputs({
      dev: true,
      includeOpenApi: false,
      onConfig: (config) => {
        ctx.config = config;
      },
      onWorkersVariants: (count) => {
        ctx.workersVariants = count;
      },
      root: ctx.root,
      workDir: ctx.workDir,
    });
    const { alias, config, framework, islandFiles, islandsAbs, manifest, serverEntry } = prepared;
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
