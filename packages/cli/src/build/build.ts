import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildRouteManifest, type ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import { collectBackendInputs } from "./backend-inputs.ts";
import {
  assertIslandDefaultExports,
  assertNoPublicRuntimeCollisions,
  assertRequiredAssets,
  copyPublicFiles,
  openapiArg,
  partitionRendered,
  scanFiles,
} from "./build-helpers.ts";
import { writeServerEntry } from "./build-outputs.ts";
import { clientIslandFiles, clientLoaderPlan } from "./client-assets.ts";
import { bodyLimitNotes, generateClientModuleEarly } from "./client-module.ts";
import { generateContentModule } from "./content-collections.ts";
import { assertNoOrphanEndpointDeclarations } from "./endpoint-orphans.ts";
import { routeTypesSource, serverEntryTypesSource } from "./entry-sources.ts";
import { frameworkAlias, frameworkDir, frameworkEntries } from "./framework-paths.ts";
import { assertGeneratedImportsDeclared } from "./generated-imports.ts";
import { generateI18nModule } from "./i18n-messages.ts";
import { generateImages } from "./image-generation.ts";
import { pageCacheModuleSource } from "./page-cache-source.ts";
import { loadAppConfig } from "./prepare-build.ts";
import { runPreparePlugins } from "./prepare-plugins.ts";
import { bundleWithVite, buildServerBundles, makeBuildBundle } from "./server-bundle.ts";
import { contentSizeNotes } from "./size-warnings.ts";
import { loadVitePlugins } from "./vite-plugins.ts";
import { prepareWorkersVariants } from "./workers-variants.ts";
import { prepareWorkDir } from "../server/cloudflare-files.ts";
import { buildOutputs } from "./build-output-phase.ts";

export interface BuildResult {
  endpoints: { file: string; method: string; path: string; rateLimitRejectsMissingIp?: boolean }[];
  feedPaths: string[];
  notes: string[];
  outDir: string;
  pages: number;
  pluginPaths: string[];
  skipped: string[];
  written: string[];
}

export interface ServerEntryLike {
  endpointList: BuildResult["endpoints"];
  health: { livenessPath: string; readinessPath: string } | null;
  islandTriggers: Record<string, string>;
  layoutDeclarations: Record<string, boolean>;
  jobs: unknown;
  openApiDocument: Record<string, unknown> | null;
  pageDeclarations: Record<
    string,
    { navigation?: string; render: string; sitemap?: boolean | readonly string[] }
  >;
  renderAll(config: ResolvedKamskiConfig): Promise<Record<string, unknown>[]>;
  renderFeeds(config: ResolvedKamskiConfig): Promise<{ path: string; xml: string }[]>;
}

const islandName = (file: string): string =>
  (file.split("/").at(-1) as string).replace(/\.(?:tsx|ts|jsx|js)$/u, "");

async function prepareBuild(root: string) {
  const config = await loadAppConfig(root);
  const workDir = join(root, ".kamski");
  const outDir = join(root, config.outDir);
  const notes: string[] = [];
  const written: string[] = [];
  await mkdir(workDir, { recursive: true });
  const stash = await prepareWorkDir(workDir);
  await writeFile(join(workDir, "page-cache.ts"), pageCacheModuleSource());
  assertGeneratedImportsDeclared(root);
  const entries = frameworkEntries(frameworkDir());
  const backendInputs = await collectBackendInputs(root, config);
  const alias = frameworkAlias(entries, backendInputs.backend);
  const vitePlugins = await loadVitePlugins({ alias, config, root, workDir });
  await runPreparePlugins({ alias, changedFiles: null, config, root, workDir });
  for (const dir of [config.routesDir, config.islandsDir, config.endpointsDir, config.feedsDir]) {
    for (const file of await scanFiles(join(root, dir))) {
      if (/\.server\.(?:tsx|ts|jsx|js)$/u.test(file)) {
        throw new Error(
          `server-only module "${dir}/${file}" is inside the ${dir} directory ("${dir}"): move it to the server directory or outside the convention directories`,
        );
      }
    }
  }
  const buildBundle = makeBuildBundle({
    alias,
    contentRuntimeFile: join(workDir, "internal", "content-runtime.ts"),
    plugins: vitePlugins,
    root,
  });
  const i18n = await generateI18nModule({ buildBundle, config, root, workDir });
  notes.push(...i18n.notes);
  const content = await generateContentModule({
    buildBundle,
    contentFile: config.contentFile,
    i18n:
      config.i18n === undefined
        ? undefined
        : {
            defaultLocale: config.i18n.defaultLocale,
            locales: config.i18n.locales,
            missingContent: config.i18n.missingContent,
          },
    root,
    workDir,
  });
  notes.push(
    ...content.notes,
    ...contentSizeNotes(
      content.collected.map((collection) => ({
        bytes: JSON.stringify(collection.entries).length,
        entries: collection.entries.length,
        name: collection.name,
        runtime: collection.definition.runtime,
      })),
    ),
  );
  if (backendInputs.endpointsFiles.length > 0) {
    const discovery = await generateClientModuleEarly({
      buildBundle,
      endpointsAbsDir: backendInputs.endpointsAbsDir,
      endpointsFiles: backendInputs.endpointsFiles,
      validationMessages: i18n.validationMessages,
      workDir,
    });
    notes.push(...bodyLimitNotes(discovery, config.maxBodyBytes));
  }
  await assertNoOrphanEndpointDeclarations({
    config,
    endpointsFiles: backendInputs.endpointsFiles,
    root,
  });
  return {
    alias,
    backendInputs,
    config,
    entries,
    i18n,
    notes,
    outDir,
    stash,
    vitePlugins,
    workDir,
    written,
  };
}

async function scanBuild(prepared: Awaited<ReturnType<typeof prepareBuild>>, root: string) {
  const { config, workDir } = prepared;
  const routeFiles = await scanFiles(join(root, config.routesDir));
  for (const file of routeFiles) {
    if (file.startsWith("api/")) {
      throw new Error(
        `routes/api is no longer supported: ${file}: move API routes to the endpoints directory as defineEndpoint() declarations`,
      );
    }
    if (file.endsWith(".md") && file.includes("[")) {
      throw new Error(`markdown routes cannot be dynamic: ${file}`);
    }
  }
  const manifest = buildRouteManifest(
    routeFiles,
    config.i18n === undefined
      ? undefined
      : { defaultLocale: config.i18n.defaultLocale, locales: config.i18n.locales },
  );
  if (config.i18n !== undefined) {
    for (const route of manifest.routes) {
      const first = route.pattern.split("/").find((segment) => segment !== "");
      if (first !== undefined && config.i18n.locales.includes(first)) {
        throw new Error(
          `route ${route.pattern} starts with the locale segment "${first}", which is reserved for locale prefixes: rename the route`,
        );
      }
    }
  }
  await writeFile(
    join(workDir, "types.d.ts"),
    routeTypesSource({ i18n: config.i18n, pages: manifest.routes }),
  );
  const islandsAbs = join(root, config.islandsDir);
  const islandFiles = (await scanFiles(islandsAbs)).filter((file) =>
    /\.(?:tsx|ts|jsx|js)$/u.test(file),
  );
  const islandNames = new Map<string, string>();
  for (const file of islandFiles) {
    const name = islandName(file);
    const previous = islandNames.get(name);
    if (previous !== undefined) {
      throw new Error(`duplicate island name "${name}": ${previous} and ${file} both declare it`);
    }
    islandNames.set(name, file);
  }
  await assertIslandDefaultExports({ files: islandFiles, islandsAbs });
  const feedsFiles = (await scanFiles(join(root, config.feedsDir))).filter((file) =>
    file.endsWith(".ts"),
  );
  const publicFiles = await scanFiles(join(root, config.publicDir));
  await assertRequiredAssets({
    publicDir: config.publicDir,
    publicFiles,
    requiredAssets: config.requiredAssets,
    root,
  });
  return { feedsFiles, islandFiles, islandsAbs, manifest, publicFiles };
}

async function renderBuild(prepared: Awaited<ReturnType<typeof prepareBuild>>, root: string) {
  const {
    alias,
    backendInputs,
    config,
    entries,
    i18n,
    notes,
    outDir,
    vitePlugins,
    workDir,
    written,
  } = prepared;
  const { feedsFiles, islandFiles, islandsAbs, manifest, publicFiles } = await scanBuild(
    prepared,
    root,
  );
  const imageStagingDir = join(workDir, "internal", "images-staging");
  await rm(imageStagingDir, { force: true, recursive: true });
  const images = await generateImages({
    config,
    frameworkInternal: entries.internalBuild,
    manifestFile: join(workDir, "images.ts"),
    root,
    stagingDir: imageStagingDir,
  });
  notes.push(...images.notes);
  const variantPairs = await prepareWorkersVariants({ config, root, workDir });
  const entryFile = await writeServerEntry({
    backendInputs,
    config,
    feedsFiles,
    framework: { internal: entries.internal, markdown: entries.markdown },
    islandFiles,
    islandsAbs,
    manifest,
    openapi: openapiArg(config),
    pageMessages: i18n.pageMessages,
    root,
    workDir,
  });
  await mkdir(join(workDir, "internal"), { recursive: true });
  await writeFile(join(workDir, "internal", "entry-server.tsx"), await readFile(entryFile, "utf8"));
  const { serverDir } = await buildServerBundles({
    alias,
    contentRuntimeFile: join(workDir, "internal", "content-runtime.ts"),
    entryFile,
    notes,
    plugins: vitePlugins,
    root,
    variantPairs,
    workDir,
  });
  const types = serverEntryTypesSource(entries.internal);
  await writeFile(join(serverDir, "entry-server.d.ts"), types);
  if (variantPairs.length > 0) {
    await writeFile(join(serverDir, "entry-server.workers.d.ts"), types);
  }
  const entry = (await import(
    `${pathToFileURL(join(serverDir, "entry-server.js")).href}?t=${Date.now()}-${Math.random()}`
  )) as ServerEntryLike;
  assertNoPublicRuntimeCollisions(publicFiles, entry.pageDeclarations);
  const renderDir = join(workDir, "internal", "render-server");
  await rm(renderDir, { force: true, recursive: true });
  await bundleWithVite({
    alias,
    entry: entryFile,
    external: ["node:*"],
    outDir: renderDir,
    plugins: vitePlugins,
    root,
    ssr: true,
  });
  const renderEntry = (await import(
    `${pathToFileURL(join(renderDir, "entry-server.js")).href}?t=${Date.now()}-${Math.random()}`
  )) as ServerEntryLike;
  const rendered = await renderEntry.renderAll(config);
  const partitioned = partitionRendered(
    rendered as { note?: string; path: string; skipped?: boolean }[],
  );
  for (const note of partitioned.notes) {
    notes.push(
      note
        .replace(
          /page (\S+) load returned a redirect to \S+; redirects cannot be represented in static output/u,
          "load for $1 returned a redirect; redirects cannot be represented in static output, so the page was skipped",
        )
        .replace(
          /page (\S+) load returned notFound\(\); the page was skipped in static output/u,
          "load for $1 returned notFound(); the page was skipped in static output",
        ),
    );
  }
  const routes = partitioned.routes as Record<string, unknown>[];
  await rm(outDir, { force: true, recursive: true });
  await mkdir(outDir, { recursive: true });
  await copyPublicFiles({ files: publicFiles, outDir, publicDir: config.publicDir, root, written });
  const clientIslands = clientIslandFiles(islandFiles, entry.islandTriggers);
  const plan = clientLoaderPlan({
    config,
    declarations: entry.pageDeclarations,
    islandCount: clientIslands.length,
    layoutDeclarations: entry.layoutDeclarations,
    layouts: manifest.layouts,
    pageMessages: i18n.pageMessages,
    pages: manifest.routes,
  });
  return {
    clientIslands,
    entries,
    entry,
    i18n,
    images,
    imageStagingDir,
    islandFiles,
    islandsAbs,
    manifest,
    notes,
    outDir,
    partitioned,
    plan,
    publicFiles,
    renderEntry,
    routes,
    serverDir,
    variantPairs,
  };
}

export async function buildApp(root: string): Promise<BuildResult> {
  const prepared = await prepareBuild(root);
  const rendered = await renderBuild(prepared, root);
  const {
    alias,
    backendInputs,
    config,
    entries,
    i18n,
    notes,
    outDir,
    stash,
    vitePlugins,
    workDir,
    written,
  } = prepared;
  const {
    clientIslands,
    entry,
    images,
    imageStagingDir,
    islandFiles,
    islandsAbs,
    manifest,
    partitioned,
    plan,
    publicFiles,
    renderEntry,
    routes,
    serverDir,
    variantPairs,
  } = rendered;
  return buildOutputs({
    alias,
    backendInputs,
    clientIslands,
    config,
    entries,
    entry,
    i18n,
    images,
    imageStagingDir,
    islandFiles,
    islandsAbs,
    manifest,
    notes,
    outDir,
    partitioned,
    plan,
    publicFiles,
    renderEntry,
    root,
    routes,
    serverDir,
    stash,
    variantPairs,
    vitePlugins,
    workDir,
    written,
  });
}
