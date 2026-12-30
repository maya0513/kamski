import { isRecord } from "../config-helpers.ts";
import { normalizePageCache, type PageCacheDeclaration } from "./load.ts";
import { assertPageInputDeclaration } from "./page-input.ts";
import type { RouteModule } from "./page-declaration.ts";
export { type LayoutDeclaration } from "./page-declaration.ts";
import { assertPageMeta } from "./page-meta.ts";
import { assertPrefetchValue } from "./prefetch.ts";
import { matchPattern } from "./route-pattern.ts";

const RENDER_MODES = new Set(["static", "server", "client"]);
const NAVIGATION_MODES = new Set(["document", "swap", "spa"]);
const LAYOUT_FIELDS = ["loading", "error", "notFound"];

export function assertLayoutDeclaration(pattern: string, value: unknown): boolean {
  if (value === undefined) {
    return false;
  }
  if (!isRecord(value)) {
    throw new TypeError(`layout ${pattern} declaration must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!LAYOUT_FIELDS.includes(key)) {
      throw new Error(
        `layout ${pattern} declaration has an unknown field "${key}": known fields are ${LAYOUT_FIELDS.join(", ")}`,
      );
    }
  }
  for (const field of LAYOUT_FIELDS) {
    if (value[field] !== undefined && typeof value[field] !== "function") {
      throw new TypeError(`layout ${pattern} must declare ${field} as a component function`);
    }
  }
  return true;
}

function assertSitemap(pattern: string, sitemap: unknown): void {
  if (typeof sitemap === "boolean") {
    if (sitemap && pattern.includes("[")) {
      throw new Error(
        `page ${pattern} declares sitemap: true but its pattern is dynamic: declare the concrete sitemap paths instead`,
      );
    }
    return;
  }
  if (!Array.isArray(sitemap)) {
    throw new TypeError(
      `page ${pattern} must declare sitemap as a boolean or an array of concrete paths`,
    );
  }
  const seen = new Set<string>();
  for (const path of sitemap) {
    if (
      typeof path !== "string" ||
      !path.startsWith("/") ||
      path.includes("//") ||
      (path.length > 1 && path.endsWith("/")) ||
      path.includes("?") ||
      path.includes("#") ||
      path.includes("\\")
    ) {
      throw new TypeError(
        `page ${pattern} must declare sitemap paths as absolute paths without a query or fragment: ${String(path)}`,
      );
    }
    if (seen.has(path)) {
      throw new Error(`page ${pattern} declares sitemap path ${path} more than once`);
    }
    seen.add(path);
    if (matchPattern(pattern, path) === null) {
      throw new Error(
        `page ${pattern} declares sitemap path ${path}, which the page pattern does not match`,
      );
    }
  }
}

function assertRenderDeclaration(pattern: string, record: Record<string, unknown>): void {
  const { render } = record;
  if (render !== undefined && (typeof render !== "string" || !RENDER_MODES.has(render))) {
    throw new TypeError(`page ${pattern} must declare render as "static", "server", or "client"`);
  }
  if ((pattern === "/404" || pattern === "/500") && render !== undefined && render !== "static") {
    throw new Error(`page ${pattern} must not declare render "${render}"`);
  }
}

function assertNavigationDeclaration(pattern: string, record: Record<string, unknown>): void {
  const { navigation } = record;
  if (navigation === "client") {
    throw new Error(
      `page ${pattern} declares navigation "client", which is no longer supported: declare navigation "swap" instead`,
    );
  }
  if (
    navigation !== undefined &&
    (typeof navigation !== "string" || !NAVIGATION_MODES.has(navigation))
  ) {
    throw new TypeError(`page ${pattern} must declare navigation as "document", "swap", or "spa"`);
  }
}

function assertNavigationCombination(pattern: string, record: Record<string, unknown>): void {
  const { navigation, render } = record;
  if (navigation === "swap" && render === "client") {
    throw new Error(
      `page ${pattern} declares navigation "swap" but renders in the browser: declare navigation "spa" or "document"`,
    );
  }
  if (navigation === "spa" && render === "server") {
    throw new Error(`page ${pattern} declares navigation "spa" but renders on the server`);
  }
  if (navigation === "spa" && render !== "client" && render !== "server") {
    throw new Error(`page ${pattern} declares navigation "spa" but renders at build time`);
  }
}

function assertPrefetchDeclaration(pattern: string, record: Record<string, unknown>): void {
  const { navigation, prefetch, render } = record;
  if (prefetch === undefined) {
    return;
  }
  assertPrefetchValue(pattern, prefetch);
  const spa = navigation === "spa" || (render === "client" && navigation === undefined);
  if (!spa && navigation !== "swap") {
    throw new Error(
      `page ${pattern} declares prefetch but does not navigate as spa or swap: name the transport with navigation "spa" or "swap" beside the prefetch declaration`,
    );
  }
}

function assertLoadDeclaration(pattern: string, record: Record<string, unknown>): void {
  const { render } = record;
  if (record.load !== undefined) {
    if (typeof record.load !== "function") {
      throw new TypeError(`page ${pattern} must export load as a function`);
    }
    if (render === undefined) {
      throw new Error(
        `page ${pattern} has a load function but no render declaration: declare render "static", "server", or "client"`,
      );
    }
  }
  if (record.getStaticPaths !== undefined) {
    if (typeof record.getStaticPaths !== "function") {
      throw new TypeError(`page ${pattern} must export getStaticPaths as a function`);
    }
    if (render !== "static") {
      throw new Error(
        `page ${pattern} exports getStaticPaths but declares render "${String(render)}": getStaticPaths belongs to static pages`,
      );
    }
  }
}

function isPageCacheDeclaration(
  value: Record<string, unknown>,
): value is Record<string, unknown> & PageCacheDeclaration {
  return typeof value.ttlSeconds === "number";
}

function assertCacheDeclaration(pattern: string, record: Record<string, unknown>): void {
  const { render } = record;
  if (record.cache !== undefined) {
    if (!isRecord(record.cache)) {
      throw new TypeError(`page ${pattern} must declare cache as an object`);
    }
    if (render !== "server") {
      throw new Error(`page ${pattern} declares cache but does not render on the server`);
    }
    if (!isPageCacheDeclaration(record.cache)) {
      throw new TypeError(
        `page ${pattern} cache must declare a positive finite ttlSeconds of at most 30 days`,
      );
    }
    normalizePageCache(pattern, record.cache);
  }
  if (record.streaming !== undefined) {
    if (typeof record.streaming !== "boolean") {
      throw new TypeError(`page ${pattern} must declare streaming as a boolean`);
    }
    if (record.streaming && render !== "server") {
      throw new Error(`page ${pattern} declares streaming but does not render on the server`);
    }
  }
}

function assertStateComponents(pattern: string, record: Record<string, unknown>): void {
  for (const field of LAYOUT_FIELDS) {
    if (record[field] !== undefined) {
      if (typeof record[field] !== "function") {
        throw new TypeError(`page ${pattern} must declare ${field} as a component function`);
      }
      if (record.render !== "client") {
        throw new Error(`page ${pattern} declares ${field} but does not render in the browser`);
      }
    }
  }
}

function assertPageFields(pattern: string, record: Record<string, unknown>): void {
  if (
    record.title !== undefined &&
    typeof record.title !== "string" &&
    typeof record.title !== "function"
  ) {
    throw new TypeError(`page ${pattern} must declare title as a string or a function of props`);
  }
  if (record.meta !== undefined && typeof record.meta !== "function") {
    assertPageMeta(record.meta, `page ${pattern}:`);
  }
  if (record.data !== undefined && !isRecord(record.data)) {
    throw new TypeError(`page ${pattern} must declare data as an object`);
  }
  if (record.sitemap !== undefined) {
    assertSitemap(pattern, record.sitemap);
  }
}

export function assertRouteModuleDeclarations(pattern: string, mod: RouteModule): void {
  const value: unknown = mod;
  if (!isRecord(value) || typeof value.default !== "function") {
    throw new TypeError(`page ${pattern} must default-export a component function`);
  }
  if (Object.hasOwn(value, "prerender")) {
    throw new Error(
      `page ${pattern} declares prerender, which is no longer supported: declare render "static" or "server" instead`,
    );
  }
  if (Object.hasOwn(value, "mode")) {
    throw new Error(
      `page ${pattern} declares mode, which is no longer supported: declare render instead`,
    );
  }
  assertRenderDeclaration(pattern, value);
  assertNavigationDeclaration(pattern, value);
  assertPrefetchDeclaration(pattern, value);
  assertLoadDeclaration(pattern, value);
  assertCacheDeclaration(pattern, value);
  assertStateComponents(pattern, value);
  assertNavigationCombination(pattern, value);
  assertPageFields(pattern, value);
  assertPageInputDeclaration(pattern, value);
}
