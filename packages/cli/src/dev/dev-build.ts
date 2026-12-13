import { readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  assertServerEntryModule,
  type FeedOutput,
  islandNameFromFile,
  type ServerEntryModule,
} from "@kamski-js/frontend/internal/build";
import { createRouter } from "@kamski-js/frontend/internal/dev";
import {
  bundleClientAssets,
  clientIslandFiles,
  writeClientEntries,
} from "../build/build-outputs.ts";

import { prepareBuildInputs } from "../build/prepare-build.ts";
import { buildServerBundle, writeServerEntryTypes } from "../build/server-bundle.ts";

import type { DevContext, DevState } from "./dev-context.ts";

async function validateStaticPaths(
  mod: ServerEntryModule,
  config: Parameters<ServerEntryModule["enumerateStaticPaths"]>[0],
): Promise<void> {
  await mod.enumerateStaticPaths(config);
}

export async function buildPass(ctx: DevContext, notify = true): Promise<void> {
  ctx.stats.builds += 1;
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
    await buildServerBundle({
      alias,
      entry: serverEntry,
      outDir: join(ctx.workDir, "internal", "server"),
      root: ctx.root,
    });
    await writeServerEntryTypes({
      frameworkInternal: framework.internal,
      serverDir: join(ctx.workDir, "internal", "server"),
      workers: false,
    });
    ctx.stamp += 1;
    const mod = assertServerEntryModule(
      await import(`${pathToFileURL(ctx.bundleFile).href}?t=${ctx.stamp}`),
    );
    const clientFiles = clientIslandFiles(islandFiles, mod.islandTriggers),
      expectedEntries = new Set(
        clientFiles.map((file) => `entry-island-${islandNameFromFile(file)}.tsx`),
      ),
      workDirFiles = await readdir(join(ctx.workDir, "internal"));
    await Promise.all(
      workDirFiles
        .filter((file) => file.startsWith("entry-island-") && !expectedEntries.has(file))
        .map(async (file) => {
          await rm(join(ctx.workDir, "internal", file));
        }),
    );
    const entries = await writeClientEntries({
      frameworkClient: framework.client,
      islandFiles: clientFiles,
      islandsAbs,
      navigation: config.clientNavigation === true,
      workDir: ctx.workDir,
    });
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
  ctx.stats.broadcasts += 1;
  for (const client of ctx.clients) {
    client.write("data: reload\n\n");
  }
}
