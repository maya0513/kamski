import {
  assertSiteOverrideEnvName,
  deepFreezePlain,
  normalizeSiteUrl,
} from "@kamski-js/core/internal";
import {
  canonicalLocaleTag,
  validateI18nConfig,
  type I18nConfig,
  type ResolvedI18nConfig,
} from "@kamski-js/i18n";
import {
  assertKnownKeys,
  isRecord,
  nonEmptyString,
  normalizeRelativePath,
  pathsOverlap,
} from "./config-helpers.ts";
import { validateCloudflareConfig, type CloudflareConfig } from "./config-cloudflare.ts";
import { validateImagesConfig, type ImagesConfig } from "./config-images.ts";
import { validateOgImageConfig, type OgImageConfig } from "./config-og-image.ts";
import { validatePwaConfig, type PwaConfig } from "./config-pwa.ts";
import { validatePlugins, type PluginDeclaration } from "./plugin.ts";
import { validateCspConfig, type CspDeclaration } from "./routing/csp.ts";

export type { CloudflareConfig } from "./config-cloudflare.ts";
export type { ImagesConfig } from "./config-images.ts";
export type { OgImageConfig } from "./config-og-image.ts";
export type { PwaConfig, PwaIcon } from "./config-pwa.ts";
export type { CspConfig, CspDeclaration, CspDirectiveValue } from "./routing/csp.ts";

export interface OpenApiConfig {
  file?: string | undefined;
  title: string;
  version: string;
}

export interface KamskiConfigInput {
  cloudflare?: CloudflareConfig | undefined;
  contentFile?: string | undefined;
  csp?: CspDeclaration | undefined;
  endpointsDir?: string | undefined;
  feedsDir?: string | undefined;
  i18n?: (Omit<I18nConfig, "defaultLocale"> & { defaultLocale?: never }) | undefined;
  images?: ImagesConfig | undefined;
  imagesDir?: string | undefined;
  islandsDir?: string | undefined;
  lang?: string | undefined;
  markdownFile?: string | undefined;
  maxBodyBytes?: number | undefined;
  ogImage?: OgImageConfig | undefined;
  openapi?: OpenApiConfig | undefined;
  outDir?: string | undefined;
  plugins?: PluginDeclaration[] | undefined;
  publicDir?: string | undefined;
  pwa?: PwaConfig | undefined;
  requiredAssets?: string[] | undefined;
  routesDir?: string | undefined;
  serverDir?: string | undefined;
  serverFile?: string | undefined;
  site?: string | undefined;
  siteOverrideEnv?: string | undefined;
  swapNavigation?: boolean | undefined;
  title?: string | undefined;
  trustedClientIpHeader?: string | undefined;
}

export interface KamskiConfig {
  cloudflare?: CloudflareConfig | undefined;
  contentFile: string;
  csp?: CspDeclaration | undefined;
  endpointsDir: string;
  feedsDir: string;
  i18n?: ResolvedI18nConfig | undefined;
  images?: ImagesConfig | undefined;
  imagesDir: string;
  islandsDir: string;
  lang: string;
  markdownFile: string;
  maxBodyBytes?: number | undefined;
  ogImage?: OgImageConfig | undefined;
  openapi?: OpenApiConfig | undefined;
  outDir: string;
  plugins?: PluginDeclaration[] | undefined;
  publicDir: string;
  pwa?: PwaConfig | undefined;
  requiredAssets?: string[] | undefined;
  routesDir: string;
  serverDir: string;
  serverFile: string;
  site?: string | undefined;
  siteOverrideEnv?: string | undefined;
  swapNavigation?: boolean | undefined;
  title: string;
  trustedClientIpHeader?: string | undefined;
}

const KNOWN_KEYS = [
  "routesDir",
  "islandsDir",
  "endpointsDir",
  "feedsDir",
  "imagesDir",
  "publicDir",
  "outDir",
  "serverDir",
  "serverFile",
  "contentFile",
  "markdownFile",
  "title",
  "lang",
  "site",
  "siteOverrideEnv",
  "swapNavigation",
  "openapi",
  "images",
  "cloudflare",
  "csp",
  "pwa",
  "ogImage",
  "i18n",
  "plugins",
  "requiredAssets",
  "maxBodyBytes",
  "trustedClientIpHeader",
];

const DIRECTORY_DEFAULTS = {
  endpointsDir: "endpoints",
  feedsDir: "feeds",
  imagesDir: "images",
  islandsDir: "islands",
  outDir: "dist",
  publicDir: "public",
  routesDir: "routes",
  serverDir: "server",
} as const;

type DirectoryKey = keyof typeof DIRECTORY_DEFAULTS;

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;

function validateOpenApi(value: unknown): OpenApiConfig {
  if (!isRecord(value)) {
    throw new TypeError("openapi must be an object");
  }
  assertKnownKeys(value, ["title", "version", "file"], "openapi");
  const openapi: OpenApiConfig = {
    title: nonEmptyString("openapi.title", value.title),
    version: nonEmptyString("openapi.version", value.version),
  };
  if (value.file !== undefined) {
    openapi.file = normalizeRelativePath("openapi.file", value.file);
  }
  return openapi;
}

function validateRequiredAssets(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new TypeError("requiredAssets must be an array");
  }
  const assets: string[] = [];
  for (const asset of value) {
    const normalized = normalizeRelativePath("requiredAssets", asset);
    if (assets.includes(normalized)) {
      throw new Error(`requiredAssets contains a duplicate: ${normalized}`);
    }
    assets.push(normalized);
  }
  return assets;
}

export type ResolvedKamskiConfig = KamskiConfig;

const DIRECTORY_KEYS: readonly DirectoryKey[] = [
  "endpointsDir",
  "feedsDir",
  "imagesDir",
  "islandsDir",
  "outDir",
  "publicDir",
  "routesDir",
  "serverDir",
];

function resolveDirectories(value: Record<string, unknown>): Record<DirectoryKey, string> {
  const directories: Record<DirectoryKey, string> = { ...DIRECTORY_DEFAULTS };
  for (const key of DIRECTORY_KEYS) {
    if (value[key] !== undefined) {
      directories[key] = normalizeRelativePath(key, value[key]);
    }
  }
  return directories;
}

function resolveLang(value: Record<string, unknown>): string {
  const langValue = value.lang === undefined ? "en" : nonEmptyString("lang", value.lang),
    lang = canonicalLocaleTag(langValue);
  if (lang === null) {
    throw new Error(`lang must be a BCP 47 language tag such as "en" or "ja-JP": ${langValue}`);
  }
  return lang;
}

function applySiteConfig(config: KamskiConfig, value: Record<string, unknown>): void {
  if (value.site !== undefined) {
    config.site = normalizeSiteUrl(value.site, "kamski config: site");
  }
  if (value.siteOverrideEnv !== undefined) {
    config.siteOverrideEnv = assertSiteOverrideEnvName(
      value.siteOverrideEnv,
      "kamski config: siteOverrideEnv",
    );
  }
  if (value.swapNavigation !== undefined) {
    if (typeof value.swapNavigation !== "boolean") {
      throw new TypeError("swapNavigation must be a boolean");
    }
    config.swapNavigation = value.swapNavigation;
  }
}

function applyFeatureConfig(
  config: KamskiConfig,
  value: Record<string, unknown>,
  lang: string,
): void {
  if (value.openapi !== undefined) {
    config.openapi = validateOpenApi(value.openapi);
  }
  if (value.images !== undefined) {
    config.images = validateImagesConfig(value.images);
  }
  if (value.cloudflare !== undefined) {
    config.cloudflare = validateCloudflareConfig(value.cloudflare);
  }
  if (value.csp !== undefined) {
    config.csp = validateCspConfig(value.csp);
  }
  if (value.pwa !== undefined) {
    config.pwa = validatePwaConfig(value.pwa);
  }
  if (value.ogImage !== undefined) {
    config.ogImage = validateOgImageConfig(value.ogImage);
  }
  if (value.i18n !== undefined) {
    config.i18n = validateI18nConfig(value.i18n, lang);
  }
  if (value.requiredAssets !== undefined) {
    config.requiredAssets = validateRequiredAssets(value.requiredAssets);
  }
}

function applyLimitConfig(config: KamskiConfig, value: Record<string, unknown>): void {
  if (value.maxBodyBytes !== undefined) {
    if (typeof value.maxBodyBytes !== "number") {
      throw new TypeError("maxBodyBytes must be a positive integer");
    }
    if (!Number.isInteger(value.maxBodyBytes) || value.maxBodyBytes < 1) {
      throw new Error(`maxBodyBytes must be a positive integer: ${value.maxBodyBytes}`);
    }
    config.maxBodyBytes = value.maxBodyBytes;
  }
  if (value.trustedClientIpHeader !== undefined) {
    if (
      typeof value.trustedClientIpHeader !== "string" ||
      !HEADER_NAME.test(value.trustedClientIpHeader)
    ) {
      throw new TypeError('trustedClientIpHeader must be a header name such as "cf-connecting-ip"');
    }
    config.trustedClientIpHeader = value.trustedClientIpHeader.toLowerCase();
  }
}

function assertDirectoriesDoNotOverlap(config: KamskiConfig): void {
  const overlapDirs: [string, string][] = [
    ["routesDir", config.routesDir],
    ["islandsDir", config.islandsDir],
    ["endpointsDir", config.endpointsDir],
    ["feedsDir", config.feedsDir],
    ["imagesDir", config.imagesDir],
    ["publicDir", config.publicDir],
    ["serverDir", config.serverDir],
  ];
  if (config.i18n !== undefined) {
    overlapDirs.push(["i18n.messagesDir", config.i18n.messagesDir]);
  }
  for (const [index, [aName, a]] of overlapDirs.entries()) {
    for (const [bName, b] of overlapDirs.slice(index + 1)) {
      if (pathsOverlap(a, b)) {
        throw new Error(`${aName} "${a}" and ${bName} "${b}" must not overlap`);
      }
    }
  }
}

export function resolveConfig(input?: KamskiConfigInput | Partial<KamskiConfig>): KamskiConfig;
export function resolveConfig(input: unknown = {}): KamskiConfig {
  const value: unknown = input;
  if (!isRecord(value)) {
    throw new TypeError("config must be an object");
  }
  assertKnownKeys(value, KNOWN_KEYS, "");
  const lang = resolveLang(value),
    config: ResolvedKamskiConfig = {
      ...resolveDirectories(value),
      contentFile:
        value.contentFile === undefined
          ? "kamski.content.ts"
          : normalizeRelativePath("contentFile", value.contentFile),
      lang,
      markdownFile:
        value.markdownFile === undefined
          ? "kamski.markdown.ts"
          : normalizeRelativePath("markdownFile", value.markdownFile),
      serverFile:
        value.serverFile === undefined
          ? "kamski.server.ts"
          : normalizeRelativePath("serverFile", value.serverFile),
      title: value.title === undefined ? "kamski app" : nonEmptyString("title", value.title),
    };
  applySiteConfig(config, value);
  applyFeatureConfig(config, value, lang);
  applyLimitConfig(config, value);
  assertDirectoriesDoNotOverlap(config);
  if (value.plugins !== undefined) {
    config.plugins = validatePlugins(value.plugins, [
      config.routesDir,
      config.publicDir,
      config.islandsDir,
      config.endpointsDir,
      config.feedsDir,
      config.imagesDir,
      config.serverDir,
      config.outDir,
    ]);
  }
  return deepFreezePlain(config);
}

export function defineConfig(config: KamskiConfigInput = {}): KamskiConfig {
  return resolveConfig(config);
}
