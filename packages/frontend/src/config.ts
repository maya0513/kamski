import type { OpenApiOptions } from "@kamski-js/core";
import {
  deepFreezePlain,
  isHttpToken,
  normalizeRelativePath as normalizePath,
} from "@kamski-js/core/internal";
import { validateCloudflare } from "./config-cloudflare.ts";
import {
  assertConfigKnownKeys,
  assertConfigRecord,
  normalizeRelativePath,
} from "./config-helpers.ts";
import { validateImages } from "./config-images.ts";
import { validateOgImage } from "./config-og-image.ts";
import { validatePwa, type PwaConfig } from "./config-pwa.ts";

export type { PwaConfig, PwaIcon } from "./config-pwa.ts";

export { assertConfigKnownKeys, assertConfigRecord } from "./config-helpers.ts";
import { validateCspConfig, type CspConfig } from "./routing/csp.ts";
import { validatePlugins, type PluginDeclaration } from "./plugin.ts";
import {
  canonicalLocaleTag,
  validateI18nConfig,
  type I18nConfig,
  type ResolvedI18nConfig,
} from "@kamski-js/i18n";

export interface KamskiConfig {
  routesDir: string;
  islandsDir: string;
  outDir: string;
  publicDir: string;
  endpointsDir: string;
  feedsDir: string;
  imagesDir: string;
  serverDir: string;
  serverFile: string;
  contentFile: string;
  title: string;
  lang: string;
  site?: string;
  images?: {
    widths?: number[];
    quality?: number;
    transformer?: string;
    formats?: ("avif" | "webp")[];
    remote?: Record<string, string>;
  };
  ogImage?: {
    fonts: string[];
  };
  swapNavigation?: boolean;
  maxBodyBytes?: number;
  trustedClientIpHeader?: string | undefined;
  requiredAssets?: string[];
  csp?: CspConfig;
  openapi?: OpenApiOptions & { file?: string };
  cloudflare?: {
    kvBindings?: string[];
    d1Bindings?: string[];
    r2Bindings?: string[];
    queueBindings?: string[];
    crons?: string[];
  };
  i18n?: ResolvedI18nConfig;
  plugins?: PluginDeclaration[];
  pwa?: PwaConfig;
}

export type KamskiConfigInput = Omit<Partial<KamskiConfig>, "i18n"> & { i18n?: I18nConfig };

const DEFAULT_CONFIG: KamskiConfig = {
  endpointsDir: "endpoints",
  feedsDir: "feeds",
  imagesDir: "images",
  islandsDir: "islands",
  lang: "en",
  outDir: "dist",
  publicDir: "public",
  routesDir: "routes",
  serverDir: "server",
  contentFile: "kamski.content.ts",
  serverFile: "kamski.server.ts",
  title: "kamski app",
};

const DIR_KEYS = [
  "routesDir",
  "islandsDir",
  "outDir",
  "publicDir",
  "endpointsDir",
  "feedsDir",
  "imagesDir",
  "serverDir",
] as const;

const PATH_KEYS = [...DIR_KEYS, "serverFile", "contentFile"] as const;

const OPENAPI_KEYS = new Set(["title", "version", "file"]);

const CONFIG_KEYS = new Set([
  ...PATH_KEYS,
  "title",
  "lang",
  "site",
  "images",
  "ogImage",
  "swapNavigation",
  "maxBodyBytes",
  "trustedClientIpHeader",
  "requiredAssets",
  "csp",
  "openapi",
  "cloudflare",
  "i18n",
  "plugins",
  "pwa",
]);

export function defineConfig(partial?: KamskiConfigInput): KamskiConfig {
  return resolveConfig(partial);
}

function assertNonEmptyString(label: string, value: unknown): asserts value is string {
  if (typeof value !== "string") {
    throw new TypeError(`kamski config: ${label} must be a non-empty string`);
  }
  if (value.length === 0) {
    throw new Error(`kamski config: ${label} must be a non-empty string`);
  }
}

function parseSiteUrl(site: string): URL {
  try {
    return new URL(site);
  } catch {
    throw new Error('kamski config: site must be an absolute URL such as "https://example.com"');
  }
}

function normalizeSite(site: unknown): string {
  if (typeof site !== "string") {
    throw new TypeError(
      'kamski config: site must be an absolute URL such as "https://example.com"',
    );
  }
  const url = parseSiteUrl(site);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error('kamski config: site must be an http(s) URL such as "https://example.com"');
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw new Error("kamski config: site must not contain credentials, query, or fragment");
  }
  return `${url.origin}${url.pathname.replace(/\/+$/u, "")}`;
}

function validateOpenApi(value: unknown): NonNullable<KamskiConfig["openapi"]> {
  assertConfigRecord("openapi", value);
  assertConfigKnownKeys("openapi.", value, OPENAPI_KEYS);
  const title: unknown = value.title,
    version: unknown = value.version;
  assertNonEmptyString("openapi.title", title);
  assertNonEmptyString("openapi.version", version);
  const openapi: NonNullable<KamskiConfig["openapi"]> = { title, version };
  if (value.file !== undefined) {
    openapi.file = normalizeRelativePath("openapi.file", value.file);
  }
  return openapi;
}

function pathsOverlap(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function assertDirLayout(merged: KamskiConfig): void {
  for (const key of DIR_KEYS) {
    normalizePath(`kamski config: ${key}`, merged[key], { reservedFirstSegment: true });
  }
  for (const [i, aKey] of DIR_KEYS.entries()) {
    for (const [j, bKey] of DIR_KEYS.entries()) {
      const a = merged[aKey],
        b = merged[bKey];
      if (j > i && aKey !== "outDir" && bKey !== "outDir" && pathsOverlap(a, b)) {
        throw new Error(
          `kamski config: ${DIR_KEYS[i]} and ${DIR_KEYS[j]} must not overlap: ${a} / ${b}`,
        );
      }
    }
  }
}

function validateTrustedClientIpHeader(merged: KamskiConfig): void {
  if (merged.trustedClientIpHeader === undefined) {
    return;
  }
  if (typeof merged.trustedClientIpHeader !== "string") {
    throw new TypeError(
      `kamski config: trustedClientIpHeader must be a header name such as "cf-connecting-ip" or "x-forwarded-for": ${JSON.stringify(merged.trustedClientIpHeader)}`,
    );
  }
  if (!isHttpToken(merged.trustedClientIpHeader)) {
    throw new Error(
      `kamski config: trustedClientIpHeader must be a header name such as "cf-connecting-ip" or "x-forwarded-for": ${JSON.stringify(merged.trustedClientIpHeader)}`,
    );
  }
  merged.trustedClientIpHeader = merged.trustedClientIpHeader.toLowerCase();
}

function validateBodyLimitAndAssets(merged: KamskiConfig): void {
  if (merged.maxBodyBytes !== undefined && typeof merged.maxBodyBytes !== "number") {
    throw new TypeError("kamski config: maxBodyBytes must be a positive integer");
  }
  if (
    merged.maxBodyBytes !== undefined &&
    (!Number.isInteger(merged.maxBodyBytes) || merged.maxBodyBytes <= 0)
  ) {
    throw new Error("kamski config: maxBodyBytes must be a positive integer");
  }
  if (merged.requiredAssets !== undefined) {
    if (!Array.isArray(merged.requiredAssets)) {
      throw new TypeError("kamski config: requiredAssets must be an array");
    }
    const seen = new Set<string>();
    merged.requiredAssets = merged.requiredAssets.map((asset) => {
      const normalized = normalizeRelativePath("requiredAssets entry", asset);
      if (seen.has(normalized)) {
        throw new Error(`kamski config: requiredAssets contains a duplicate: ${normalized}`);
      }
      seen.add(normalized);
      return normalized;
    });
  }
}

export function resolveConfig(partial?: KamskiConfigInput): KamskiConfig {
  if (partial !== undefined) {
    assertConfigRecord("config", partial);
    assertConfigKnownKeys("", partial, CONFIG_KEYS);
  }
  const { i18n: i18nInput, ...rest } = partial ?? {};
  const merged: KamskiConfig = { ...DEFAULT_CONFIG, ...rest };
  for (const key of PATH_KEYS) {
    merged[key] = normalizeRelativePath(key, merged[key]);
  }
  assertDirLayout(merged);
  assertNonEmptyString("title", merged.title);
  assertNonEmptyString("lang", merged.lang);
  const canonicalLang = canonicalLocaleTag(merged.lang);
  if (canonicalLang === null) {
    throw new Error(
      `kamski config: lang must be a BCP 47 language tag such as "ja" or "ja-JP": ${JSON.stringify(merged.lang)}`,
    );
  }
  merged.lang = canonicalLang;
  if (merged.swapNavigation !== undefined && typeof merged.swapNavigation !== "boolean") {
    throw new TypeError("kamski config: swapNavigation must be a boolean");
  }
  validateBodyLimitAndAssets(merged);
  validateTrustedClientIpHeader(merged);
  if (merged.csp !== undefined) {
    merged.csp = validateCspConfig(merged.csp);
  }
  if (merged.site !== undefined) {
    merged.site = normalizeSite(merged.site);
  }
  if (merged.images !== undefined) {
    merged.images = validateImages(merged.images);
  }
  if (merged.ogImage !== undefined) {
    merged.ogImage = validateOgImage(merged.ogImage);
  }
  if (merged.pwa !== undefined) {
    merged.pwa = validatePwa(merged.pwa);
  }
  if (merged.openapi !== undefined) {
    merged.openapi = validateOpenApi(merged.openapi);
  }
  if (merged.cloudflare !== undefined) {
    merged.cloudflare = validateCloudflare(merged.cloudflare);
  }
  if (merged.plugins !== undefined) {
    merged.plugins = validatePlugins(merged.plugins, [
      merged.routesDir,
      merged.islandsDir,
      merged.endpointsDir,
      merged.feedsDir,
      merged.publicDir,
      merged.outDir,
    ]);
  }
  if (i18nInput !== undefined) {
    merged.i18n = validateI18nConfig(i18nInput, canonicalLang);
    for (const key of DIR_KEYS) {
      const dir = merged[key];
      const { messagesDir } = merged.i18n;
      if (pathsOverlap(dir, messagesDir)) {
        throw new Error(
          `kamski config: i18n.messagesDir and ${key} must not overlap: ${messagesDir} / ${dir}`,
        );
      }
    }
  }
  return deepFreezePlain(merged, { respectMutable: false });
}
