import type { OpenApiOptions } from "@kamski-js/core";
import { isRecord } from "@kamski-js/core/internal";
import { validateCspConfig, type CspConfig } from "./routing/csp.ts";
import {
  canonicalLocaleTag,
  validateI18nConfig,
  type I18nConfig,
  type ResolvedI18nConfig,
} from "./i18n/config.ts";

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
  images?: { widths?: number[]; quality?: number; transformer?: string };
  swapNavigation?: boolean;
  maxBodyBytes?: number;
  trustedClientIpHeader?: string | undefined;
  requiredAssets?: string[];
  csp?: CspConfig;
  openapi?: OpenApiOptions & { file?: string };
  cloudflare?: { kvBindings?: string[]; d1Bindings?: string[]; r2Bindings?: string[] };
  i18n?: ResolvedI18nConfig;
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

const IMAGE_KEYS = new Set(["widths", "quality", "transformer"]);
const OPENAPI_KEYS = new Set(["title", "version", "file"]);
const CLOUDFLARE_KEYS = new Set(["kvBindings", "d1Bindings", "r2Bindings"]);
const RESERVED_BINDING_NAMES = new Set(["ASSETS", "__proto__", "constructor", "prototype"]);

const CONFIG_KEYS = new Set([
  "routesDir",
  "islandsDir",
  "outDir",
  "publicDir",
  "endpointsDir",
  "feedsDir",
  "imagesDir",
  "serverDir",
  "serverFile",
  "contentFile",
  "title",
  "lang",
  "site",
  "images",
  "swapNavigation",
  "maxBodyBytes",
  "trustedClientIpHeader",
  "requiredAssets",
  "csp",
  "openapi",
  "cloudflare",
  "i18n",
]);

export function defineConfig(partial?: KamskiConfigInput): KamskiConfig {
  return resolveConfig(partial);
}

function assertRecord(label: string, value: unknown): asserts value is Record<string, unknown> {
  if (!isRecord(value)) {
    throw new Error(`kamski config: ${label} must be an object`);
  }
}

function assertKnownKeys(
  label: string,
  value: Record<string, unknown>,
  known: ReadonlySet<string>,
): void {
  for (const key of Object.keys(value)) {
    if (!known.has(key)) {
      throw new Error(`kamski config: unknown key: ${label}${key}`);
    }
  }
}

function assertNonEmptyString(label: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`kamski config: ${label} must be a non-empty string`);
  }
}

function normalizeRelativePath(label: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(`kamski config: ${label} must be a string`);
  }
  if (value.startsWith("/") || value.includes("\\") || /^[A-Za-z]:/u.test(value)) {
    throw new Error(`kamski config: ${label} must be a relative path: ${value}`);
  }
  if (value.split("/").includes("..")) {
    throw new Error(`kamski config: ${label} must not contain ".." segments: ${value}`);
  }
  const normalized = value
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".")
    .join("/");
  if (normalized.length === 0) {
    throw new Error(`kamski config: ${label} must not be empty`);
  }
  return normalized;
}

function parseSiteUrl(site: string): URL {
  try {
    return new URL(site);
  } catch {
    throw new Error(`kamski config: site must be an absolute URL: ${site}`);
  }
}

function normalizeSite(site: unknown): string {
  if (typeof site !== "string") {
    throw new TypeError(`kamski config: site must be an absolute URL: ${String(site)}`);
  }
  const url = parseSiteUrl(site);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`kamski config: site must be an http(s) URL: ${site}`);
  }
  if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
    throw new Error(
      `kamski config: site must not contain credentials, query, or fragment: ${site}`,
    );
  }
  return `${url.origin}${url.pathname.replace(/\/+$/u, "")}`;
}

function validateImages(value: unknown): NonNullable<KamskiConfig["images"]> {
  assertRecord("images", value);
  const images = { ...value } as NonNullable<KamskiConfig["images"]>;
  assertKnownKeys("images.", images, IMAGE_KEYS);
  if (images.widths !== undefined && !Array.isArray(images.widths)) {
    throw new Error("kamski config: images.widths must be an array");
  }
  if ((images.widths?.length ?? 0) > 16) {
    throw new Error("kamski config: images.widths must contain at most 16 entries");
  }
  for (const width of images.widths ?? []) {
    if (!Number.isInteger(width) || width <= 0 || width > 8192) {
      throw new Error(`kamski config: images.widths must be positive integers: ${width}`);
    }
  }
  if (images.quality !== undefined) {
    const { quality } = images;
    if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
      throw new Error(`kamski config: images.quality must be an integer from 1 to 100: ${quality}`);
    }
  }
  if (images.transformer !== undefined) {
    images.transformer = normalizeRelativePath("images.transformer", images.transformer);
  }
  return images;
}

function validateOpenApi(value: unknown): NonNullable<KamskiConfig["openapi"]> {
  assertRecord("openapi", value);
  assertKnownKeys("openapi.", value, OPENAPI_KEYS);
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

function validateBindingNames(
  label: "kvBindings" | "d1Bindings" | "r2Bindings",
  names: readonly string[] | undefined,
  taken: ReadonlySet<string>,
): Set<string> {
  if (names !== undefined && !Array.isArray(names)) {
    throw new Error(`kamski config: cloudflare.${label} must be an array`);
  }
  const seen = new Set<string>();
  for (const name of names ?? []) {
    if (typeof name !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) {
      throw new Error(
        `kamski config: cloudflare.${label} entries must be binding names (letters, digits, and underscores, not starting with a digit): ${name}`,
      );
    }
    if (RESERVED_BINDING_NAMES.has(name)) {
      throw new Error(
        `kamski config: cloudflare.${label} must not contain ${name}: ASSETS is reserved for static assets, and __proto__, constructor, and prototype are reserved names`,
      );
    }
    if (seen.has(name)) {
      throw new Error(`kamski config: cloudflare.${label} contains a duplicate: ${name}`);
    }
    if (taken.has(name)) {
      throw new Error(
        `kamski config: cloudflare.${label} contains a name also declared in another cloudflare binding list: ${name}`,
      );
    }
    seen.add(name);
  }
  return seen;
}

function validateCloudflare(value: unknown): NonNullable<KamskiConfig["cloudflare"]> {
  assertRecord("cloudflare", value);
  const cloudflare = { ...value } as NonNullable<KamskiConfig["cloudflare"]>;
  assertKnownKeys("cloudflare.", cloudflare, CLOUDFLARE_KEYS);
  const kvNames = validateBindingNames("kvBindings", cloudflare.kvBindings, new Set()),
    d1Names = validateBindingNames("d1Bindings", cloudflare.d1Bindings, kvNames);
  validateBindingNames("r2Bindings", cloudflare.r2Bindings, new Set([...kvNames, ...d1Names]));
  return cloudflare;
}

function assertDirLayout(merged: KamskiConfig): void {
  for (const key of DIR_KEYS) {
    const first = String(merged[key].split("/").shift());
    if (first === ".git" || first === ".kamski" || first === "node_modules") {
      throw new Error(`kamski config: ${key} must not be inside ${first}: ${merged[key]}`);
    }
  }
  for (const [i, aKey] of DIR_KEYS.entries()) {
    for (const [j, bKey] of DIR_KEYS.entries()) {
      const a = merged[aKey],
        b = merged[bKey];
      if (
        j > i &&
        aKey !== "outDir" &&
        bKey !== "outDir" &&
        (a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`))
      ) {
        throw new Error(
          `kamski config: ${DIR_KEYS[i]} and ${DIR_KEYS[j]} must not overlap: ${a} / ${b}`,
        );
      }
    }
  }
}

const HEADER_NAME = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/u;

function validateTrustedClientIpHeader(merged: KamskiConfig): void {
  if (merged.trustedClientIpHeader === undefined) {
    return;
  }
  if (
    typeof merged.trustedClientIpHeader !== "string" ||
    !HEADER_NAME.test(merged.trustedClientIpHeader)
  ) {
    throw new Error(
      `kamski config: trustedClientIpHeader must be a header name such as "cf-connecting-ip" or "x-forwarded-for": ${JSON.stringify(merged.trustedClientIpHeader)}`,
    );
  }
  merged.trustedClientIpHeader = merged.trustedClientIpHeader.toLowerCase();
}

function validateBodyLimitAndAssets(merged: KamskiConfig): void {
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
    assertRecord("config", partial);
    assertKnownKeys("", partial, CONFIG_KEYS);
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
    throw new Error("kamski config: swapNavigation must be a boolean");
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
  if (merged.openapi !== undefined) {
    merged.openapi = validateOpenApi(merged.openapi);
  }
  if (merged.cloudflare !== undefined) {
    merged.cloudflare = validateCloudflare(merged.cloudflare);
  }
  if (i18nInput !== undefined) {
    merged.i18n = validateI18nConfig(i18nInput, canonicalLang);
    for (const key of DIR_KEYS) {
      const dir = merged[key];
      const { messagesDir } = merged.i18n;
      if (
        dir === messagesDir ||
        dir.startsWith(`${messagesDir}/`) ||
        messagesDir.startsWith(`${dir}/`)
      ) {
        throw new Error(
          `kamski config: i18n.messagesDir and ${key} must not overlap: ${messagesDir} / ${dir}`,
        );
      }
    }
  }
  return merged;
}
