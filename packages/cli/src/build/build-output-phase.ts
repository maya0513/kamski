import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import {
  parseHeadersFile,
  staticContentSecurityPolicy,
  writeBuildManifest,
} from "@kamski-js/frontend/internal";
import { writeOpenApiDocument } from "./build-helpers.ts";
import { writeOutDirExtras, writeRenderedPages } from "./build-outputs.ts";
import { appClientBoundary } from "./client-assets.ts";
import { clientBoundaryOptions } from "./client-boundary.ts";
import { islandEntrySource, loaderEntrySource, pageEntrySource } from "./entry-sources.ts";
import { collectAppPluginOutputs, writePluginOutputs } from "./plugin-outputs.ts";
import { pwaReservedPaths, writePwaFiles } from "./pwa-output.ts";
import { bundleWithVite, listBundleFiles } from "./server-bundle.ts";
import { toPosix } from "./shared.ts";
import { serverBundleSizeNotesForWorkDir } from "./size-warnings.ts";
import { sitemapPlan } from "./sitemap.ts";
import { collectBuildStylesheets } from "./stylesheets.ts";
import { writeCloudflareOutput } from "../server/cloudflare-files.ts";
import type { BuildContext } from "./build-context.ts";
import type { BuildResult } from "./build.ts";

function islandName(file: string): string {
  return (file.split("/").at(-1) as string).replace(/\.(?:tsx|ts|jsx|js)$/u, "");
}

async function buildClientAssets(ctx: BuildContext) {
  const {
    alias,
    backendInputs,
    clientIslands,
    config,
    entries,
    images,
    islandsAbs,
    outDir,
    plan,
    publicFiles,
    root,
    serverDir,
    vitePlugins,
    workDir,
    written,
  } = ctx;
  const boundary = clientBoundaryOptions(appClientBoundary(root, config, backendInputs), alias);
  let loaderSrc: string | undefined;
  const clientCssFiles: string[] = [];
  if (plan.needsLoader || clientIslands.length > 0 || plan.pageFiles.length > 0) {
    const clientEntryDir = join(workDir, "internal", "client-entries");
    await rm(clientEntryDir, { force: true, recursive: true });
    await mkdir(clientEntryDir, { recursive: true });
    const inputs: Record<string, string> = {};
    const loaderFile = join(clientEntryDir, "client.ts");
    await writeFile(
      loaderFile,
      loaderEntrySource(entries.client, {
        i18n: plan.loader.i18n,
        imageManifestFile:
          Object.keys(images.manifest).length > 0 ? join(workDir, "images.ts") : undefined,
        lang: plan.loader.lang,
        mountIslands: clientIslands.length > 0,
        pageMessages: plan.loader.pageMessages,
        routes: plan.loader.routes.length > 0 ? plan.loader.routes : undefined,
        title: plan.loader.title,
      }),
    );
    inputs.client = loaderFile;
    await writeFile(
      join(workDir, "internal", "entry-client.tsx"),
      await readFile(loaderFile, "utf8"),
    );
    for (const file of clientIslands) {
      const entryPath = join(clientEntryDir, `island-${islandName(file)}.ts`);
      await writeFile(entryPath, islandEntrySource(join(islandsAbs, file)));
      inputs[`islands/${islandName(file)}`] = entryPath;
    }
    for (const page of plan.pageFiles) {
      const route = plan.loader.routes.find((candidate) => candidate.pattern === page.pattern);
      const name = (route?.src ?? "").replace(/^\/assets\/pages\//u, "").replace(/\.js$/u, "");
      const entryPath = join(clientEntryDir, `page-${name}.ts`);
      await writeFile(
        entryPath,
        pageEntrySource(
          join(root, config.routesDir, page.file),
          page.layoutFiles.map((file) => join(root, config.routesDir, file)),
        ),
      );
      inputs[`pages/${name}`] = entryPath;
    }
    const assetsDir = join(outDir, "assets");
    const files = await bundleWithVite({
      alias,
      boundary,
      client: true,
      contentRuntimeFile: join(workDir, "internal", "content-runtime.ts"),
      entry: inputs,
      minify: true,
      outDir: assetsDir,
      plugins: vitePlugins,
      root,
    });
    for (const file of files) {
      if (file.endsWith(".css")) {
        clientCssFiles.push(join(assetsDir, file));
      } else {
        const recorded = toPosix(relative(root, join(assetsDir, file)));
        if (!written.includes(recorded)) {
          written.push(recorded);
        }
      }
    }
    loaderSrc = "/assets/client.js";
  }
  const serverCssFiles = (await listBundleFiles(serverDir))
    .filter((file) => file.endsWith(".css"))
    .map((file) => join(serverDir, file));
  const stylesheets = await collectBuildStylesheets({
    clientCssFiles,
    outDir,
    outDirName: config.outDir,
    publicFiles,
    root,
    serverCssFiles,
    written,
  });
  for (const file of clientCssFiles) {
    await rm(file, { force: true });
  }
  return { loaderSrc, stylesheets };
}

export async function buildOutputs(ctx: BuildContext): Promise<BuildResult> {
  const { alias, config, entry, images, imageStagingDir, manifest, notes, outDir, partitioned } =
    ctx;
  const {
    publicFiles,
    renderEntry,
    root,
    routes,
    serverDir,
    stash,
    variantPairs,
    workDir,
    written,
  } = ctx;
  const { loaderSrc, stylesheets } = await buildClientAssets(ctx);
  const pagePaths = await writeRenderedPages({
    config,
    loaderSrc,
    outDir,
    publicFiles,
    root,
    routes: routes as never,
    stylesheets,
    written,
  });
  const feedOutputs = await renderEntry.renderFeeds(config);
  const extras = await writeOutDirExtras({
    config,
    csp: staticContentSecurityPolicy(config.csp),
    declarations: entry.pageDeclarations,
    feedOutputs,
    imageFiles: images.files,
    imageStagingDir,
    outDir,
    pagePaths,
    publicFiles,
    renderedRoutes: routes as never,
    root,
    site: config.site,
    workDir,
    written,
  });
  if (config.openapi !== undefined) {
    await writeOpenApiDocument({
      document: entry.openApiDocument,
      file: config.openapi.file,
      notes,
      outDir,
      root,
      written,
    });
  }
  const pluginOutputs = await collectAppPluginOutputs({
    alias,
    config,
    endpoints: entry.endpointList,
    feeds: extras.feedPaths,
    health: entry.health,
    pages: sitemapPlan({
      declarations: entry.pageDeclarations,
      i18n:
        config.i18n === undefined
          ? undefined
          : {
              defaultLocale: config.i18n.defaultLocale,
              locales: config.i18n.locales,
              localize: (path: string, locale: string): string =>
                locale === config.i18n?.defaultLocale && !config.i18n.prefixDefaultLocale
                  ? path
                  : `/${locale}${path === "/" ? "" : path}`,
            },
      routes: (
        routes as {
          alternates?: { href?: string; locale: string; path?: string }[];
          path: string;
          pattern?: string;
        }[]
      ).map((route) => ({
        alternates: (route.alternates ?? []).map((a) => ({
          locale: a.locale,
          path: a.path ?? a.href ?? route.path,
        })),
        path: route.path,
        pattern: route.pattern ?? route.path,
      })),
    }).paths.toSorted(),
    publicFiles,
    reservedPages: [
      ...manifest.routes.map((route) => route.pattern),
      ...pagePaths,
      ...pwaReservedPaths(config),
    ],
    root,
    workDir,
    writtenPaths: written.map((file) => {
      const normalized = toPosix(file);
      const prefix = `${config.outDir}/`;
      return normalized.startsWith(prefix) ? `/${normalized.slice(prefix.length)}` : normalized;
    }),
  });
  const pluginPaths = await writePluginOutputs({ outDir, outputs: pluginOutputs, root, written });
  await writePwaFiles({ config, outDir, publicFiles, root, written });
  const userHeaders = publicFiles.includes("_headers")
    ? await readFile(join(root, config.publicDir, "_headers"), "utf8").catch(() => null)
    : null;
  await writeBuildManifest(root, {
    config,
    feedPaths: extras.feedPaths,
    hasError: manifest.errorFile !== null,
    hasNotfound: manifest.notfoundFile !== null,
    pages: manifest.routes.map((route) => route.pattern),
    staticHeaderRules: userHeaders === null ? [] : parseHeadersFile(userHeaders),
    stylesheets,
  });
  await writeCloudflareOutput({
    assetsSourceDir: outDir,
    config,
    entry,
    entryImport:
      variantPairs.length > 0 ? "../server/entry-server.workers.js" : "../server/entry-server.js",
    feedPaths: extras.feedPaths,
    hasError: manifest.errorFile !== null,
    hasNotfound: manifest.notfoundFile !== null,
    loaderSrc,
    pages: manifest.routes.map((route) => route.pattern),
    root,
    stash,
    stylesheets,
    workDir,
    workersDir: variantPairs.length > 0 ? serverDir : undefined,
  });
  notes.push(...serverBundleSizeNotesForWorkDir(workDir, variantPairs.length > 0));
  written.splice(0, written.length, ...written.toSorted());
  return {
    endpoints: entry.endpointList,
    feedPaths: extras.feedPaths,
    notes,
    outDir: config.outDir,
    pages: routes.length,
    pluginPaths,
    skipped: partitioned.skipped,
    written,
  };
}
