export interface KamskiConfig {
  routesDir: string;
  islandsDir: string;
  outDir: string;
  publicDir: string;
  endpointsDir: string;
  feedsDir: string;
  imagesDir: string;
  serverFile: string;
  title: string;
  lang: string;
  site?: string;
  images?: { widths?: number[]; quality?: number; transformer?: string };
  clientNavigation?: boolean;
  openapi?: { title: string; version: string; file?: string };
  cloudflare?: { kvBindings?: string[]; d1Bindings?: string[] };
}

export const DEFAULT_CONFIG: KamskiConfig = {
  endpointsDir: "endpoints",
  feedsDir: "feeds",
  imagesDir: "images",
  islandsDir: "islands",
  lang: "en",
  outDir: "dist",
  publicDir: "public",
  routesDir: "routes",
  serverFile: "kamski.server.ts",
  title: "kamski app",
};

export function defineConfig(partial?: Partial<KamskiConfig>): KamskiConfig {
  return resolveConfig(partial);
}

function assertRelativePath(label: string, value: string): void {
  if (value.length === 0) {
    throw new Error(`kamski config: ${label} must not be empty`);
  }
  if (value.startsWith("/")) {
    throw new Error(`kamski config: ${label} must be a relative path: ${value}`);
  }
  if (value.split("/").includes("..")) {
    throw new Error(`kamski config: ${label} must not contain ".." segments: ${value}`);
  }
}

function parseSiteUrl(site: string): URL {
  try {
    return new URL(site);
  } catch {
    throw new Error(`kamski config: site must be an absolute URL: ${site}`);
  }
}

function normalizeSite(site: string): string {
  const url = parseSiteUrl(site);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error(`kamski config: site must be an http(s) URL: ${site}`);
  }
  return site.replace(/\/+$/u, "");
}

function validateImages(images: NonNullable<KamskiConfig["images"]>): void {
  for (const width of images.widths ?? []) {
    if (!Number.isInteger(width) || width <= 0) {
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
    const { transformer } = images;
    if (transformer.length === 0 || transformer.startsWith("/")) {
      throw new Error(`kamski config: images.transformer must be a relative path: ${transformer}`);
    }
  }
}

function validateOpenApi(openapi: NonNullable<KamskiConfig["openapi"]>): void {
  if (openapi.title.length === 0) {
    throw new Error("kamski config: openapi.title must not be empty");
  }
  if (openapi.version.length === 0) {
    throw new Error("kamski config: openapi.version must not be empty");
  }
  const file = openapi.file ?? "openapi.json";
  if (file.length === 0 || file.startsWith("/")) {
    throw new Error(`kamski config: openapi.file must be a relative path: ${file}`);
  }
}

function validateBindingNames(
  label: "kvBindings" | "d1Bindings",
  names: readonly string[],
  taken: ReadonlySet<string>,
): Set<string> {
  const seen = new Set<string>();
  for (const name of names) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/u.test(name)) {
      throw new Error(
        `kamski config: cloudflare.${label} entries must be binding names (letters, digits, and underscores, not starting with a digit): ${name}`,
      );
    }
    if (name === "ASSETS") {
      throw new Error(
        `kamski config: cloudflare.${label} must not contain ASSETS, which is reserved for static assets`,
      );
    }
    if (seen.has(name)) {
      throw new Error(`kamski config: cloudflare.${label} contains a duplicate: ${name}`);
    }
    if (taken.has(name)) {
      throw new Error(
        `kamski config: cloudflare.${label} contains a name also declared in cloudflare.kvBindings: ${name}`,
      );
    }
    seen.add(name);
  }
  return seen;
}

function validateCloudflare(cloudflare: NonNullable<KamskiConfig["cloudflare"]>): void {
  const kvNames = validateBindingNames("kvBindings", cloudflare.kvBindings ?? [], new Set());
  validateBindingNames("d1Bindings", cloudflare.d1Bindings ?? [], kvNames);
}

export function resolveConfig(partial?: Partial<KamskiConfig>): KamskiConfig {
  const merged: KamskiConfig = { ...DEFAULT_CONFIG, ...partial };
  for (const key of [
    "routesDir",
    "islandsDir",
    "outDir",
    "publicDir",
    "endpointsDir",
    "feedsDir",
    "imagesDir",
  ] as const) {
    assertRelativePath(key, merged[key]);
  }
  assertRelativePath("serverFile", merged.serverFile);
  if (merged.site !== undefined) {
    merged.site = normalizeSite(merged.site);
  }
  if (merged.images !== undefined) {
    validateImages(merged.images);
  }
  if (merged.openapi !== undefined) {
    validateOpenApi(merged.openapi);
  }
  if (merged.cloudflare !== undefined) {
    validateCloudflare(merged.cloudflare);
  }
  return merged;
}
