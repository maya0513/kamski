import { existsSync } from "node:fs";
import { cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { renderDocument, type ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import { localizePath } from "@kamski-js/i18n";
import type { BackendInputs } from "./backend-inputs.ts";
import { frameworkShimSource } from "./framework-shim.ts";
import { markdownShimSource } from "./markdown-shim.ts";
import { writeStaticHeadersFile, writeStaticRedirectsFile } from "./headers-file.ts";
import type { PageMessages } from "./i18n-messages.ts";
import { writeOgImage } from "./og-output.ts";
import { pageCacheModuleSource } from "./page-cache-source.ts";
import { pluginServerDescriptors } from "./plugin-outputs.ts";
import { serverEntrySource } from "./server-entry.ts";
import { isRecord, toPosix } from "./shared.ts";
import { renderSitemapXml, sitemapPlan } from "./sitemap.ts";

export interface RouteManifestLike {
  appFile: string | null;
  errorFile: string | null;
  layouts: { file: string; pattern: string }[];
  middlewareFiles: string[];
  notfoundFile: string | null;
  routes: {
    file: string;
    markdown?: boolean | undefined;
    markdownFiles?: Record<string, string> | undefined;
    pattern: string;
  }[];
}

export async function writeServerEntry(args: {
  backendInputs: BackendInputs & { endpointsAbsDir: string };
  config: ResolvedKamskiConfig;
  dev?: boolean | undefined;
  feedsFiles: readonly string[];
  framework: { internal: string; markdown: string };
  generation?: string | undefined;
  islandFiles: readonly string[];
  islandsAbs: string;
  manifest: RouteManifestLike;
  openapi: { title: string; version: string } | null;
  pageMessages?: PageMessages | undefined;
  root: string;
  workDir: string;
}): Promise<string> {
  const internalDir = join(args.workDir, "internal");
  await mkdir(internalDir, { recursive: true });
  const shimFile = join(internalDir, "framework.ts");
  await writeFile(shimFile, frameworkShimSource());
  const markdownShimFile = join(internalDir, "markdown.ts");
  await writeFile(markdownShimFile, markdownShimSource(toPosix(args.framework.markdown)));
  const pageCacheFile = join(args.workDir, "page-cache.ts");
  await writeFile(pageCacheFile, pageCacheModuleSource());
  const pages = args.manifest.routes.map((route) => ({
    file: route.file,
    ...(route.markdown === undefined ? {} : { markdown: route.markdown }),
    ...(route.markdownFiles === undefined ? {} : { markdownFiles: route.markdownFiles }),
    ...(route.markdownFiles === undefined || args.config.i18n === undefined
      ? {}
      : {
          markdownI18n: {
            defaultLocale: args.config.i18n.defaultLocale,
            missingContent: args.config.i18n.missingContent,
          },
        }),
    pattern: route.pattern,
  }));
  const source = serverEntrySource({
    appFile: args.manifest.appFile,
    dev: args.dev,
    endpointsAbsDir: args.backendInputs.endpointsAbsDir,
    endpointsFiles: args.backendInputs.endpointsFiles,
    errorFile: args.manifest.errorFile,
    feedsAbsDir: join(args.root, args.config.feedsDir),
    feedsFiles: args.feedsFiles,
    frameworkInternal: shimFile,
    frameworkMarkdown: markdownShimFile,
    generation: args.generation,
    imagesManifestFile: join(args.workDir, "images.ts"),
    islandFiles: args.islandFiles,
    islandsAbsDir: args.islandsAbs,
    layouts: args.manifest.layouts,
    markdownFile: existsSync(join(args.root, args.config.markdownFile))
      ? join(args.root, args.config.markdownFile)
      : null,
    maxBodyBytes: args.config.maxBodyBytes,
    middlewareFile: args.manifest.middlewareFiles.find((file) => !file.includes("/")) ?? null,
    notfoundFile: args.manifest.notfoundFile,
    openapi: args.openapi,
    pageCacheFile,
    pageMessages: args.pageMessages,
    pages,
    plugins: pluginServerDescriptors(args.root, args.config),
    root: args.root,
    routesDir: args.config.routesDir,
    serverFile: args.backendInputs.serverFile,
    site: args.config.site,
    siteOverrideEnv: args.config.siteOverrideEnv,
  });
  const entryFile = join(args.workDir, "entry-server.tsx");
  await writeFile(entryFile, source);
  return entryFile;
}

export interface RenderedRouteLike {
  alternates?: readonly { href?: string; locale: string; path?: string }[] | undefined;
  clientEnv?: Record<string, unknown> | undefined;
  clientPage?: boolean | undefined;
  locale?: string | undefined;
  meta?: unknown;
  navigation?: string | undefined;
  page: { bodyHtml: string; islands: unknown[] };
  path: string;
  pattern?: string | undefined;
  title: string;
}

function htmlFileFor(path: string): string {
  if (path === "/") {
    return "index.html";
  }
  if (path === "/404") {
    return "404.html";
  }
  if (path === "/500") {
    return "500.html";
  }
  return `${path.slice(1)}/index.html`;
}

export async function writeRenderedPages(args: {
  config: ResolvedKamskiConfig;
  loaderSrc: string | undefined;
  outDir: string;
  publicFiles: readonly string[];
  root: string;
  routes: readonly RenderedRouteLike[];
  stylesheets?: readonly string[] | undefined;
  written: string[];
}): Promise<string[]> {
  const paths: string[] = [];
  for (const route of args.routes) {
    let meta = isRecord(route.meta) ? { ...route.meta } : route.meta;
    const ogPath = await writeOgImage(
      {
        config: args.config,
        outDir: args.outDir,
        publicFiles: args.publicFiles,
        root: args.root,
        written: args.written,
      },
      { meta: route.meta, path: route.path, title: route.title },
    );
    if (ogPath !== undefined && isRecord(meta)) {
      meta = { ...meta, image: ogPath };
    }
    const renderedPaths = new Set(args.routes.map((candidate) => candidate.path));
    const alternates = (route.alternates ?? [])
      .filter((alternate) => renderedPaths.has(alternate.href ?? alternate.path ?? route.path))
      .map((alternate) => {
        const path = alternate.href ?? alternate.path ?? route.path;
        return {
          href:
            args.config.site === undefined || path.startsWith("http")
              ? path
              : `${args.config.site.replace(/\/$/u, "")}${path === "/" ? "/" : path}`,
          locale: alternate.locale,
        };
      });
    const defaultAlternate = alternates.find(
      (alternate) => alternate.locale === args.config.i18n?.defaultLocale,
    );
    const navigationSrc =
      route.navigation === "swap" && route.page.islands.length === 0 ? args.loaderSrc : undefined;
    const html = renderDocument({
      alternates,
      ...(defaultAlternate === undefined ? {} : { defaultAlternateHref: defaultAlternate.href }),
      clientEnv: route.clientEnv,
      clientPage: route.clientPage === true,
      lang: route.locale ?? args.config.lang,
      loaderSrc: args.loaderSrc,
      meta: meta as never,
      navigationSrc,
      page: route.page as never,
      pathname: route.path,
      pwa: args.config.pwa,
      site: args.config.site,
      stylesheets: args.stylesheets,
      title: route.title,
    });
    const file = htmlFileFor(route.path);
    const target = join(args.outDir, file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, html);
    const recorded = toPosix(relative(args.root, target));
    if (!args.written.includes(recorded)) {
      args.written.push(recorded);
    }
    paths.push(route.path);
  }
  return paths;
}

export async function writeFeedFiles(args: {
  feeds: readonly { path: string; xml: string }[];
  outDir: string;
  root: string;
  written: string[];
}): Promise<string[]> {
  const paths: string[] = [];
  for (const feed of args.feeds) {
    if (paths.includes(feed.path)) {
      throw new Error(`duplicate feed path ${JSON.stringify(feed.path)}: feed paths are unique`);
    }
    const target = join(args.outDir, feed.path.slice(1));
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, feed.xml);
    const recorded = toPosix(relative(args.root, target));
    if (!args.written.includes(recorded)) {
      args.written.push(recorded);
    }
    paths.push(feed.path);
  }
  return paths;
}

export async function writeSitemap(args: {
  alternatesByPath?: ReadonlyMap<string, readonly { locale: string; path: string }[]> | undefined;
  outDir: string;
  paths: readonly string[];
  root: string;
  site: string;
  written: string[];
}): Promise<void> {
  await mkdir(args.outDir, { recursive: true });
  const target = join(args.outDir, "sitemap.xml");
  await writeFile(target, renderSitemapXml(args.site, args.paths, args.alternatesByPath));
  const recorded = toPosix(relative(args.root, target));
  if (!args.written.includes(recorded)) {
    args.written.push(recorded);
  }
}

export async function writeOutDirExtras(args: {
  config?: ResolvedKamskiConfig | undefined;
  csp?: string | undefined;
  declarations?:
    | Readonly<Record<string, { render: string; sitemap?: boolean | readonly string[] }>>
    | undefined;
  feedOutputs: readonly { path: string; xml: string }[];
  imageFiles: readonly string[];
  imageStagingDir?: string | undefined;
  outDir: string;
  pagePaths: readonly string[];
  publicFiles?: readonly string[] | undefined;
  renderedRoutes?: readonly RenderedRouteLike[] | undefined;
  root: string;
  site: string | undefined;
  userHeadersSource?: string | null | undefined;
  userRedirectsSource?: string | null | undefined;
  workDir: string;
  written: string[];
}): Promise<{ feedPaths: string[] }> {
  await mkdir(args.outDir, { recursive: true });
  if (args.imageStagingDir !== undefined && args.imageFiles.length > 0) {
    const target = join(args.outDir, "images");
    await rm(target, { force: true, recursive: true });
    await cp(join(args.imageStagingDir, "images"), target, { recursive: true });
    for (const file of args.imageFiles) {
      const recorded = toPosix(relative(args.root, join(args.outDir, file)));
      if (!args.written.includes(recorded)) {
        args.written.push(recorded);
      }
    }
  }
  const feedPaths = await writeFeedFiles({
    feeds: args.feedOutputs,
    outDir: args.outDir,
    root: args.root,
    written: args.written,
  });
  if (args.site !== undefined) {
    let paths: string[] | undefined;
    let alternatesByPath;
    if (args.declarations !== undefined && args.renderedRoutes !== undefined) {
      const plan = sitemapPlan({
        declarations: args.declarations,
        i18n:
          args.config?.i18n === undefined
            ? undefined
            : {
                defaultLocale: args.config.i18n.defaultLocale,
                locales: args.config.i18n.locales,
                localize: (path: string, locale: string): string =>
                  localizePath(path, locale, args.config?.i18n as never),
              },
        routes: args.renderedRoutes.map((route) => ({
          alternates: (route.alternates ?? []).map((alternate) => ({
            locale: alternate.locale,
            path: alternate.path ?? alternate.href ?? route.path,
          })),
          path: route.path,
          pattern: route.pattern ?? route.path,
        })),
      });
      paths = plan.paths;
      alternatesByPath = plan.alternatesByPath;
    } else {
      paths = args.pagePaths.filter((path) => path !== "/404" && path !== "/500");
    }
    await writeSitemap({
      alternatesByPath,
      outDir: args.outDir,
      paths,
      root: args.root,
      site: args.site,
      written: args.written,
    });
  }
  let userHeaders = args.userHeadersSource ?? null;
  if (userHeaders === null && args.publicFiles?.includes("_headers") === true) {
    userHeaders = await readFile(
      join(args.root, args.config?.publicDir ?? "public", "_headers"),
      "utf8",
    ).catch(() => null);
  }
  await writeStaticHeadersFile({
    csp: args.csp,
    outDir: args.outDir,
    root: args.root,
    userSource: userHeaders,
    written: args.written,
  });
  let userRedirects = args.userRedirectsSource ?? null;
  if (userRedirects === null && args.publicFiles?.includes("_redirects") === true) {
    userRedirects = await readFile(
      join(args.root, args.config?.publicDir ?? "public", "_redirects"),
      "utf8",
    ).catch(() => null);
  }
  await writeStaticRedirectsFile({
    outDir: args.outDir,
    paths: [...args.pagePaths, ...feedPaths],
    root: args.root,
    userSource: userRedirects,
    written: args.written,
  });
  return { feedPaths };
}
