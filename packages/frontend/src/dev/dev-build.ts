import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { assertServerEntryModule, type ServerEntryModule } from "../build/server-entry-module.ts";
import { bundleClientAssets, writeClientEntries } from "../build/build-outputs.ts";
import type { FeedOutput } from "../build/feed.ts";
import { prepareBuildInputs } from "../build/prepare-build.ts";
import { buildServerBundle, writeServerEntryTypes } from "../build/server-bundle.ts";
import { islandNameFromFile } from "../render/island.ts";
import { createRouter } from "../routing/router.ts";
import type { DevContext, DevState } from "./dev-context.ts";
import { noteDevBroadcast, noteDevBuild } from "./dev-test-state.ts";

async function validateStaticPaths(
  mod: ServerEntryModule,
  config: Parameters<ServerEntryModule["enumerateStaticPaths"]>[0],
): Promise<void> {
  await mod.enumerateStaticPaths(config);
}

export async function buildPass(ctx: DevContext, notify = true): Promise<void> {
  noteDevBuild(ctx);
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
      pageCacheGeneration: ctx.pageCacheGeneration,
      root: ctx.root,
      workDir: ctx.workDir,
    });
    const {
      alias,
      config,
      contentDirs,
      framework,
      islandFiles,
      islandsAbs,
      manifest,
      notes,
      serverEntry,
    } = prepared;
    for (const note of notes) {
      console.warn(note);
    }
    ctx.contentDirs = contentDirs;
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
    const [entries] = await Promise.all([
      writeClientEntries({
        frameworkClient: framework.client,
        islandFiles,
        islandsAbs,
        navigation: config.clientNavigation === true,
        workDir: ctx.workDir,
      }),
      buildServerBundle({
        alias,
        entry: serverEntry,
        outDir: join(ctx.workDir, "server"),
        root: ctx.root,
      }),
    ]);
    await writeServerEntryTypes({
      frameworkInternal: framework.internal,
      serverDir: join(ctx.workDir, "server"),
      workers: false,
    });
    ctx.stamp += 1;
    const mod = assertServerEntryModule(
      await import(`${pathToFileURL(ctx.bundleFile).href}?t=${ctx.stamp}`),
    );
    const [feedOutputs] = await Promise.all([
      (async (): Promise<FeedOutput[]> => {
        await validateStaticPaths(mod, config);
        return mod.renderFeeds(config);
      })(),
      bundleClientAssets({
        alias,
        entries,
        frameworkClient: framework.client,
        minify: false,
        outDir: ctx.assetsDir,
        root: ctx.root,
      }),
    ]);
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
