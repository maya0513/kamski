function frameworkShimChunk0(): string {
  return `export * from "@kamski-js/frontend/internal";
import { Component, Fragment, h, type ComponentChildren, type ComponentType } from "preact";
import { Slot } from "@kamski-js/frontend";
import { assertHealthDeclaration, assertJobsDeclaration, assertLifecycle, assertPageCacheStoreDeclaration, assertPageInputDeclaration, attachJobQueue, createPrefixedPageCacheStore, deepFreezePlain, markdownParamsSchema, normalizePageCache as normalizePageCacheImpl, renderFeedXml, renderPageStream, resolvePageCacheStore, resolveSite as resolveSiteImpl, type DispatchHooks, type FeedOutput, type HealthDeclaration, type Lifecycle, type Middleware, type PageCacheStore } from "@kamski-js/frontend/internal";
export { attachJobQueue, createPrefixedPageCacheStore, deepFreezePlain, resolvePageCacheStore };
export async function renderPageResolved(node: ComponentChildren, options: { clientEnv?: unknown; imageManifest?: unknown; islandInfo?: unknown } = {}): Promise<{ bodyHtml: string; islands: { id: number; name: string; props: string; src: string; trigger: string }[] }> {
  const iterator = renderPageStream(node as never, options as never)[Symbol.asyncIterator]();
  let html = "";
  let islands: { id: number; name: string; props: string; src: string; trigger: string }[] = [];
  for (;;) {
    const step = await iterator.next();
    if (step.done === true) { if (Array.isArray(step.value)) islands = step.value as typeof islands; break; }
    html += step.value;
  }
  html = html.replace(/<script[^>]*>globalThis[.]__kamskiAsync=[^]*?<[/]script>/gu, "");
  for (;;) {
    const match = /<div hidden id="kamski-async-src-([0-9]+)">/u.exec(html);
    if (match === null) break;
    const id = match[1] as string;
    const start = match.index + match[0].length;
    let depth = 1;
    let index = start;
    while (depth > 0 && index < html.length) {
      const nextOpen = html.indexOf("<div", index);
      const nextClose = html.indexOf("</div>", index);
      if (nextClose === -1) break;
      if (nextOpen !== -1 && nextOpen < nextClose) { depth += 1; index = nextOpen + 4; }
      else { depth -= 1; index = nextClose + 6; if (depth === 0) index = nextClose; }
    }
    const inner = html.slice(start, index);
    const rest = html.slice(index + 6);
    const after = rest.startsWith("<script") ? rest.slice(rest.indexOf("</" + "script>") + 9) : rest;
    html = html.slice(0, match.index) + after;
    const pattern = new RegExp('<span data-kamski-async-start="' + id + '" hidden></span>[^]*?<span data-kamski-async-end="' + id + '" hidden></span>', "u");
    html = html.replace(pattern, () => inner);
  }
  return { bodyHtml: html, islands };
}
export function resolveSite(declaration: { site?: string; siteOverrideEnv?: string }, env: unknown): string | undefined { return resolveSiteImpl(declaration, env as Record<string, string | undefined> | undefined); }
export function normalizePageCache(pattern: string, declaration: unknown): NormalizedPageCache { return normalizePageCacheImpl(pattern, declaration as never) as NormalizedPageCache; }
export type { DispatchHooks, FeedOutput, HealthDeclaration, Lifecycle, Middleware, PageCacheStore };
export interface NormalizedPageCache { tags: string[]; ttlMs: number; varyHeaders: string[]; varyQuery: string[] }
export interface PageDeclarationSummary { cache?: boolean | undefined; hasLoad?: boolean; navigation?: string | undefined; prefetch?: { freshFor: string; on: "intent" } | undefined; render: string; sitemap?: boolean | readonly string[] | undefined; streaming?: boolean | undefined; title?: string }
export interface ExpandedPath { params: Record<string, string | string[]> | undefined; path: string }
export type LoadFunction<Ctx, Locale, Params> = (context: { ctx: Ctx; locale: Locale; params: Params; pathname: string; request: Request; searchParams: Record<string, unknown> }) => unknown;
export interface RouteModule<Ctx = unknown> { [key: string]: unknown; cache?: unknown | undefined; data?: unknown | undefined; default: ComponentType<never>; getStaticPaths: (context: { ctx: Ctx; locale: string }) => Promise<never> | never; load?: unknown | undefined; meta?: unknown | undefined; navigation?: string | undefined; params?: unknown | undefined; prefetch?: { freshFor: string; on: "intent" } | undefined; render?: string | undefined; searchParams?: unknown | undefined; sitemap?: boolean | readonly string[] | undefined; streaming?: boolean | undefined; title?: unknown }
export type RuntimeResult = Record<string, unknown>;
export type RenderAllItem = Record<string, unknown>;
export interface PageMessages { defaultLocale: string; messages: Record<string, Record<string, string>> }
export function pageMessageText(messages: PageMessages | undefined, locale: string, key: string): string {
  const standard: Record<string, string> = { loadFailed: "This page could not be loaded.", loading: "Loading\u2026", notFound: "Not found.", retry: "Retry" };
  return messages?.messages[locale]?.[key] ?? (messages === undefined ? undefined : messages.messages[messages.defaultLocale]?.[key]) ?? standard[key] ?? key;
}
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null && !Array.isArray(value); }
const PAGE_FIELDS = ["render", "navigation", "prefetch", "params", "searchParams", "load", "getStaticPaths", "cache", "streaming", "loading", "error", "notFound", "title", "meta", "data", "sitemap"];
export function withMarkdownParams<Ctx>(pattern: string, mod: RouteModule<Ctx>): RouteModule<Ctx> {
  const params = markdownParamsSchema(pattern);
  return params === undefined ? mod : { ...mod, params };
}
export function routeModule<Ctx = unknown>(input: { default: ComponentType<never>; page?: object }): RouteModule<Ctx> {
  const record: unknown = input;
  if (!isRecord(record)) throw new TypeError("page declaration must be an object");
  for (const field of [...PAGE_FIELDS, "mode", "prerender"]) {
    if (Object.hasOwn(record, field)) throw new Error(\`page module exports \${field} beside the component: declare it with export const page = definePage({ \${field}: ... })\`);
  }
  if (typeof record.default !== "function") throw new TypeError("page declaration must be an object with a default component export");
  const page = record.page;
  if (page === undefined) return { default: record.default as ComponentType<never> } as RouteModule<Ctx>;
  if (!isRecord(page)) throw new TypeError("page declaration must be an object");
  if (Object.hasOwn(page, "mode")) throw new Error('page declaration field "mode" is no longer supported: declare render instead');
  for (const key of Object.keys(page)) {
    if (!PAGE_FIELDS.includes(key)) throw new Error(\`page declaration has an unknown field "\${key}": known fields are \${PAGE_FIELDS.join(", ")}\`);
  }
  return { ...page, default: record.default as ComponentType<never> } as RouteModule<Ctx>;
}
function matchPattern(pattern: string, pathname: string): boolean {
  const wanted = pattern.split("/").filter((s) => s !== ""), actual = pathname.split("/").filter((s) => s !== "");
  for (let i = 0; i < wanted.length; i += 1) {
    const segment = wanted[i] as string;
    if (segment.startsWith("[...")) return actual.length >= i;
    if (actual[i] === undefined) return false;
    if (!segment.startsWith("[") && segment !== actual[i]) return false;
  }
  return wanted.length === actual.length;
}
function assertMeta(pattern: string, meta: unknown): void {
  if (!isRecord(meta)) throw new TypeError(\`page \${pattern}: meta must be an object\`);
  const fields = ["description", "image", "imageAlt", "type", "canonical", "robots", "structuredData", "ogImage"];
  for (const key of Object.keys(meta)) if (!fields.includes(key)) throw new Error(\`page \${pattern}: meta has an unknown field "\${key}": known fields are \${fields.join(", ")}\`);
  for (const field of fields.slice(0, 6)) if (meta[field] !== undefined && typeof meta[field] !== "string") throw new TypeError(\`page \${pattern}: meta.\${field} must be a string\`);
  if (meta.ogImage !== undefined && meta.ogImage !== true) {
    if (!isRecord(meta.ogImage)) throw new TypeError(\`page \${pattern}: meta.ogImage must be true or an object\`);
    for (const key of Object.keys(meta.ogImage)) {
      if (key !== "title" && key !== "description") throw new Error(\`page \${pattern}: meta.ogImage has an unknown field "\${key}": known fields are title, description\`);
      if (typeof meta.ogImage[key] !== "string") throw new TypeError(\`page \${pattern}: meta.ogImage.\${key} must be a string\`);
    }
  }
  if (meta.structuredData !== undefined) {
    const entries = Array.isArray(meta.structuredData) ? meta.structuredData : [meta.structuredData];
    if (entries.length === 0) throw new Error(\`page \${pattern}: meta.structuredData must not be empty\`);
    for (const entry of entries) if (!isRecord(entry) || typeof entry["@type"] !== "string" || entry["@type"] === "") throw new TypeError(\`page \${pattern}: meta.structuredData must be an object or array of objects each carrying a "@type" string\`);
    const seen = new Set<object>();
    const walk = (value: unknown): void => {
      if (value === null || typeof value === "string" || typeof value === "boolean") return;
      if (typeof value === "number" && Number.isFinite(value)) return;
      if (Array.isArray(value) || isRecord(value)) {
        if (seen.has(value)) throw new Error(\`page \${pattern}: meta.structuredData must be JSON data without cycles\`);
        seen.add(value);
        for (const item of Array.isArray(value) ? value : Object.values(value)) walk(item);
        seen.delete(value);
      }
      throw new Error(\`page \${pattern}: meta.structuredData must be JSON data without cycles\`);
    };
    walk(meta.structuredData);
  }
} `;
}
function frameworkShimChunk1(): string {
  return `export function assertRouteModuleDeclarations(pattern: string, mod: RouteModule<never>): void {
  const record: Record<string, unknown> = mod;
  if (typeof record.default !== "function") throw new TypeError(\`page \${pattern} must default-export a component function\`);
  if (Object.hasOwn(record, "prerender")) throw new Error(\`page \${pattern} declares prerender, which is no longer supported: declare render "static" or "server" instead\`);
  if (Object.hasOwn(record, "mode")) throw new Error(\`page \${pattern} declares mode, which is no longer supported: declare render instead\`);
  const render = record.render;
  if (render !== undefined && render !== "static" && render !== "server" && render !== "client") throw new TypeError(\`page \${pattern} must declare render as "static", "server", or "client"\`);
  if ((pattern === "/404" || pattern === "/500") && render !== undefined && render !== "static") throw new Error(\`page \${pattern} must not declare render "\${String(render)}"\`);
  const navigation = record.navigation;
  if (navigation === "client") throw new Error(\`page \${pattern} declares navigation "client", which is no longer supported: declare navigation "swap" instead\`);
  if (navigation !== undefined && navigation !== "document" && navigation !== "swap" && navigation !== "spa") throw new TypeError(\`page \${pattern} must declare navigation as "document", "swap", or "spa"\`);
  const prefetch = record.prefetch as Record<string, unknown> | null | undefined;
  if (prefetch !== undefined && (typeof prefetch !== "object" || prefetch === null || prefetch.on !== "intent" || typeof prefetch.freshFor !== "string" || !/^\\d+(?:ms|s|m)$/.test(prefetch.freshFor))) throw new TypeError(\`page \${pattern} must declare prefetch as { on: "intent", freshFor: "30s" }\`);
  if (prefetch !== undefined && Object.keys(prefetch).some((key) => key !== "on" && key !== "freshFor")) throw new Error(\`page \${pattern} prefetch has an unknown field: known fields are on, freshFor\`);
  if (prefetch !== undefined && navigation !== "spa" && navigation !== "swap" && !(render === "client" && navigation === undefined)) throw new Error(\`page \${pattern} declares prefetch but does not navigate as spa or swap: name the transport with navigation "spa" or "swap" beside the prefetch declaration\`);
  if (record.load !== undefined) {
    if (typeof record.load !== "function") throw new TypeError(\`page \${pattern} must export load as a function\`);
    if (render === undefined) throw new Error(\`page \${pattern} has a load function but no render declaration: declare render "static", "server", or "client"\`);
  }
  if (record.getStaticPaths !== undefined) {
    if (typeof record.getStaticPaths !== "function") throw new TypeError(\`page \${pattern} must export getStaticPaths as a function\`);
    if (render !== undefined && render !== "static") throw new Error(\`page \${pattern} exports getStaticPaths but declares render "\${String(render)}": getStaticPaths belongs to static pages\`);
  }
  if (record.cache !== undefined) {
    if (!isRecord(record.cache)) throw new TypeError(\`page \${pattern} must declare cache as an object\`);
    if (render !== "server") throw new Error(\`page \${pattern} declares cache but does not render on the server\`);
    normalizePageCache(pattern, record.cache as never);
  }
  if (record.streaming !== undefined) {
    if (typeof record.streaming !== "boolean") throw new TypeError(\`page \${pattern} must declare streaming as a boolean\`);
    if (record.streaming && render !== "server") throw new Error(\`page \${pattern} declares streaming but does not render on the server\`);
  }
  for (const field of ["loading", "error", "notFound"]) {
    if (record[field] !== undefined) {
      if (typeof record[field] !== "function") throw new TypeError(\`page \${pattern} must declare \${field} as a component function\`);
      if (render !== "client") throw new Error(\`page \${pattern} declares \${field} but does not render in the browser\`);
    }
  }
  if (navigation === "swap" && render === "client") throw new Error(\`page \${pattern} declares navigation "swap" but renders in the browser: declare navigation "spa" or "document"\`);
  if (navigation === "spa" && render === "server") throw new Error(\`page \${pattern} declares navigation "spa" but renders on the server\`);
  if (navigation === "spa" && render !== "client" && render !== "server") throw new Error(\`page \${pattern} declares navigation "spa" but renders at build time\`);
  if (record.title !== undefined && typeof record.title !== "string" && typeof record.title !== "function") throw new TypeError(\`page \${pattern} must declare title as a string or a function of props\`);
  if (record.meta !== undefined && typeof record.meta !== "function") assertMeta(pattern, record.meta);
  if (record.data !== undefined && !isRecord(record.data)) throw new TypeError(\`page \${pattern} must declare data as an object\`);
  if (record.sitemap !== undefined) {
    if (typeof record.sitemap === "boolean") {
      if (record.sitemap && pattern.includes("[")) throw new Error(\`page \${pattern} declares sitemap: true but its pattern is dynamic: declare the concrete sitemap paths instead\`);
    } else if (!Array.isArray(record.sitemap)) {
      throw new TypeError(\`page \${pattern} must declare sitemap as a boolean or an array of concrete paths\`);
    } else {
      const seen = new Set<string>();
      for (const path of record.sitemap) {
        if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("?") || path.includes("#") || path.includes("\\\\")) throw new TypeError(\`page \${pattern} must declare sitemap paths as absolute paths without a query or fragment: \${String(path)}\`);
        if (seen.has(path)) throw new Error(\`page \${pattern} declares sitemap path \${path} more than once\`);
        seen.add(path);
        if (!matchPattern(pattern, path)) throw new Error(\`page \${pattern} declares sitemap path \${path}, which the page pattern does not match\`);
      }
    }
  }
  assertPageInputDeclaration(pattern, record as never);
}
export function assertLayoutDeclaration(pattern: string, value: unknown): boolean {
  if (value === undefined) return false;
  if (!isRecord(value)) throw new TypeError(\`layout \${pattern} declaration must be an object\`);
  for (const key of Object.keys(value)) if (!["loading", "error", "notFound"].includes(key)) throw new Error(\`layout \${pattern} declaration has an unknown field "\${key}": known fields are loading, error, notFound\`);
  for (const field of ["loading", "error", "notFound"]) if (value[field] !== undefined && typeof value[field] !== "function") throw new TypeError(\`layout \${pattern} must declare \${field} as a component function\`);
  return true;
}
function isClassComponent(component: ComponentType<never>): boolean {
  const proto: unknown = (component as { prototype?: unknown }).prototype;
  return typeof proto === "object" && proto !== null && (proto instanceof Component || Object.getPrototypeOf(proto) === Component.prototype);
}
export function composePage(component: ComponentType<never>, props: Record<string, unknown>, extractSlots: boolean): { content: ComponentChildren; slots: Record<string, ComponentChildren> } {
  if (!extractSlots || isClassComponent(component)) return { content: h(component as never, props as never), slots: {} };
  const result: unknown = (component as (props: Record<string, unknown>) => unknown)(props);
  if (!isRecord(result) || !("type" in result) || !("props" in result)) return { content: h(Fragment, null, result as ComponentChildren), slots: {} };
  const vnode = result as { props: { children?: ComponentChildren; name?: string }; type: unknown };
  if (vnode.type !== Fragment && vnode.type !== Slot) return { content: result as ComponentChildren, slots: {} };
  const children = vnode.type === Fragment ? (vnode.props.children ?? []) : [result];
  const content: ComponentChildren[] = [], slotParts = new Map<string, ComponentChildren[]>();
  for (const child of Array.isArray(children) ? children : [children]) {
    const childRecord: unknown = child;
    if (isRecord(childRecord) && childRecord.type === Slot && isRecord(childRecord.props) && typeof childRecord.props.name === "string") {
      const parts = slotParts.get(childRecord.props.name) ?? [];
      parts.push((childRecord.props.children ?? null) as ComponentChildren);
      slotParts.set(childRecord.props.name, parts);
    } else content.push(child as ComponentChildren);
  }
  const slots: Record<string, ComponentChildren> = {};
  for (const [name, parts] of slotParts) Object.defineProperty(slots, name, { configurable: true, enumerable: true, value: parts.length === 1 ? parts[0] : h(Fragment, null, ...parts), writable: true });
  return { content: h(Fragment, null, ...content), slots };
}
export function layoutElement(layout: ComponentType<never>, props: Record<string, unknown>, content: ComponentChildren): ComponentChildren {
  if (isClassComponent(layout)) throw new TypeError("layout must be a component function, not a class component");
  return h(layout as never, props as never, content);
}
const BRAND = Symbol.for("kamski.loadResult");
function validateTags(pattern: string, tags: readonly unknown[]): string[] {
  if (tags.length > 32) throw new Error(\`cache for \${pattern} must list at most 32 cache tags: \${tags.length}\`);
  const out: string[] = []; for (const entry of tags) {
    let tag: string;
    if (isRecord(entry) && Reflect.get(entry, Symbol.for("kamski.cacheTagTarget")) === true) {
      if (typeof entry.tag !== "string" || entry.tag === "" || entry.tag.length > 128 || /[{}]/u.test(entry.tag)) throw new Error(\`cache for \${pattern} must list cache tags derived with defineCacheTag()\`);
      tag = entry.tag;
    } else if (isRecord(entry) && Reflect.get(entry, Symbol.for("kamski.cacheTag")) === true) {
      if (typeof entry.template !== "string" || entry.template === "" || entry.template.length > 128) throw new Error("cache tag template must be a non-empty string of at most 128 characters");
      if (entry.template.includes("{")) throw new Error(\`cache for \${pattern} lists the cache tag \${entry.template} without values: fill its placeholders with .for({ ... })\`);
      tag = entry.template;
    } else throw new TypeError(\`cache for \${pattern} must list cache tags declared with defineCacheTag(), not string tags\`);
    if (!out.includes(tag)) out.push(tag);
  } return out;
}
function assertProps(pattern: string, props: unknown): Record<string, unknown> {
  if (!isRecord(props)) throw new TypeError(\`load for \${pattern} must return a props object, redirect(), notFound(), or withCacheTags()\`);
  for (const key of ["params", "searchParams", "request", "kamskiLoadResult"]) if (Object.hasOwn(props, key)) throw new Error(\`load for \${pattern} must not return the reserved keys "params", "searchParams", "request", or "kamskiLoadResult" in props\`);
  return props;
}
export type LoadOutcome = { cacheTags: string[]; kind: "props"; props: Record<string, unknown> } | { kind: "redirect"; status: number; url: string } | { kind: "notfound" };
export function resolveLoadOutcome(pattern: string, result: unknown): LoadOutcome {
  const brand = isRecord(result) ? Reflect.get(result, BRAND) : undefined;
  if (brand === "redirect" && isRecord(result)) return { kind: "redirect", status: result.status as number, url: result.url as string };
  if (brand === "notfound") return { kind: "notfound" };
  if (brand === "cache-tags" && isRecord(result)) return { cacheTags: validateTags(pattern, result.tags as unknown[]), kind: "props", props: assertProps(pattern, result.props) };
  return { cacheTags: [], kind: "props", props: assertProps(pattern, result) };
}
export function expandCacheTags(pattern: string, tags: readonly string[], params: Record<string, string | string[]>): string[] {
  const out: string[] = [];
  for (const tag of tags) {
    const value = tag.replaceAll(/\\{(?<name>[A-Za-z_][A-Za-z0-9_]*)\\}/gu, (_match, name: string) => {
      const param = params[name];
      if (param === undefined) throw new Error(\`cache for \${pattern} tag \${tag} needs param \${name} and the route supplied none\`);
`;
}
function frameworkShimChunk2(): string {
  return `      return Array.isArray(param) ? param.join("/") : param;
    });
    if (value.length > 128) throw new Error(\`cache for \${pattern} must expand tags to at most 128 characters\`);
    if (!out.includes(value)) out.push(value);
  }
  return out;
}
export function effectiveNavigation(render: string, declared: string | undefined, swapNavigation: boolean | undefined): string {
  if (declared !== undefined) return declared;
  if (render === "client") return "spa";
  return swapNavigation === true ? "swap" : "document";
}
export function layoutPatternsFor(layouts: readonly string[], pathname: string): string[] {
  return layouts.filter((layout) => layout === "/" || pathname === layout || pathname.startsWith(\`\${layout}/\`)).toSorted((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b));
}
export function triggerToString(trigger: unknown): string {
  if (typeof trigger === "string") return trigger;
  if (isRecord(trigger) && typeof trigger.media === "string") return \`media:\${trigger.media}\`;
  if (isRecord(trigger) && isRecord(trigger.idle)) return \`idle:\${String(trigger.idle.timeoutMs)}\`;
  throw new Error(\`unknown hydrate trigger "\${String(trigger)}"\`);
}
export interface FeedDefinition { declaration: { description?: string; language?: string; link: string; path: string; title: string }; items: (context: { ctx: unknown; locale: string }) => unknown }
export function assertFeedDefinition(value: unknown, file: string): FeedDefinition {
  const fail = (): never => { throw new Error(\`feed file \${file} must default-export the result of defineFeed()\`); };
  if (!isRecord(value) || typeof value.items !== "function" || !isRecord(value.declaration)) return fail();
  const declaration = value.declaration;
  if (typeof declaration.path !== "string" || typeof declaration.title !== "string" || typeof declaration.link !== "string") return fail();
  if (declaration.path.includes("..") || declaration.path.includes("\\\\") || !declaration.path.startsWith("/") || !declaration.path.endsWith(".xml")) throw new Error(\`feed path must be an absolute path ending in .xml: \${declaration.path}\`);
  if (declaration.title === "") throw new TypeError("feed title must not be empty");
  let url: URL;
  try { url = new URL(declaration.link); } catch { throw new Error('feed link must be an absolute URL such as "https://example.com/feed"'); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error('feed link must be an http(s) URL such as "https://example.com/feed"');
  return value as unknown as FeedDefinition;
}
export async function renderFeed(definition: FeedDefinition, context: { ctx: unknown; locale: string }, i18n?: { defaultLocale: string; prefixDefaultLocale: boolean }): Promise<FeedOutput> {
  const items: unknown = await definition.items(context);
  if (!Array.isArray(items)) throw new TypeError(\`feed items for \${definition.declaration.path} must return an array\`);
  let declaration = definition.declaration, path = declaration.path;
  if (i18n !== undefined) {
    const prefix = context.locale === i18n.defaultLocale && !i18n.prefixDefaultLocale ? "" : \`/\${context.locale}\`;
    path = \`\${prefix}\${declaration.path}\`;
    const url = new URL(declaration.link);
    url.pathname = \`\${prefix}\${url.pathname === "/" ? "" : url.pathname}\`;
    declaration = { ...declaration, language: context.locale, link: url.toString().replace(/\\/$/u, "") };
  }
  return { path, xml: renderFeedXml(declaration, items as never) };
}
export interface ServerDeclaration { [key: string]: unknown; createCtx: (platform: never) => unknown }
export function assertServerDeclaration<Declaration>(value: Declaration): Declaration & ServerDeclaration {
  if (value === undefined) throw new Error("kamski server file must default-export the result of defineServer()");
  if (!isRecord(value)) throw new TypeError("kamski server file must default-export the result of defineServer()");
  const known = ["bindings", "createCtx", "env", "health", "hooks", "jobs", "lifecycle", "pageCacheStore"];
  for (const key of Object.keys(value)) if (!known.includes(key)) throw new Error(\`kamski server declaration has an unknown field "\${key}": known fields are \${known.join(", ")}\`);
  if (typeof value.createCtx !== "function") throw new TypeError("kamski server declaration must declare createCtx as a function");
  for (const field of ["env", "bindings"]) { const declaration = value[field]; if (declaration !== undefined && (!isRecord(declaration) || !isRecord(declaration.shape) || Object.keys(declaration.shape).length === 0)) throw new TypeError(\`kamski server declaration \${field} must be a declaration with a non-empty shape\`); }
  if (value.hooks !== undefined) {
    if (!isRecord(value.hooks)) throw new TypeError("kamski server declaration hooks must be an object");
    for (const key of Object.keys(value.hooks)) {
      if (!["onRequest", "onResponse", "onError", "onAfterError"].includes(key)) throw new Error(\`kamski server declaration hooks has an unknown field "\${key}": known fields are onRequest, onResponse, onError, onAfterError\`);
      if (value.hooks[key] !== undefined && typeof value.hooks[key] !== "function") throw new TypeError(\`kamski server declaration hooks.\${key} must be a function\`);
    }
  }
  if (value.pageCacheStore !== undefined) assertPageCacheStoreDeclaration(value.pageCacheStore);
  const health = value.health === undefined ? undefined : assertHealthDeclaration(value.health);
  const lifecycle = value.lifecycle === undefined ? undefined : assertLifecycle(value.lifecycle);
  if (health !== undefined && lifecycle !== undefined && (health as { lifecycle?: unknown }).lifecycle !== lifecycle) throw new Error("kamski server declaration health and lifecycle must share one lifecycle: pass the same defineLifecycle() result to both");
  if (value.jobs !== undefined) assertJobsDeclaration(value.jobs, "kamski server declaration jobs");
  return value as Declaration & ServerDeclaration;
}
function patternsOverlap(a: string, b: string): boolean {
  const as = a.split("/").filter((s) => s !== ""), bs = b.split("/").filter((s) => s !== "");
  const overlap = (index: number): boolean => {
    const x = as[index], y = bs[index];
    if (x?.startsWith("[...") === true || y?.startsWith("[...") === true) return true;
    if (x === undefined || y === undefined) return x === y;
    if (!x.startsWith("[") && !y.startsWith("[") && x !== y) return false;
    return overlap(index + 1);
  };
  return overlap(0);
}
export function assertNoEndpointConflicts(pagePatterns: readonly string[], endpoints: readonly { method: string; path: string }[]): void {
  for (const endpoint of endpoints) {
    if (endpoint.method === "GET" || endpoint.method === "HEAD") {
      for (const pattern of pagePatterns) if (patternsOverlap(pattern, endpoint.path)) throw new Error(\`route conflict: page \${pattern} overlaps endpoint \${endpoint.method} \${endpoint.path}\`);
    }
  }
}
export interface PluginServerContribution { hooks?: DispatchHooks; middleware?: Middleware }
export function resolveServerPlugin(name: string, exported: unknown, options: unknown): PluginServerContribution {
  let value = exported;
  if (typeof exported === "function") {
    try { value = Reflect.apply(exported, undefined, [options]); } catch (error) { throw new Error(\`plugin "\${name}" server module failed: \${error instanceof Error ? error.message : String(error)}\`, { cause: error }); }
  }
  const where = \`plugin "\${name}" server contribution\`;
  if (!isRecord(value)) throw new TypeError(\`\${where} must be a server contribution object\`);
  for (const key of Object.keys(value)) if (key !== "middleware" && key !== "hooks") throw new Error(\`\${where} has an unknown field "\${key}": known fields are middleware, hooks\`);
  const contribution: PluginServerContribution = {};
  if (value.middleware !== undefined) {
    if (typeof value.middleware !== "function") throw new TypeError(\`\${where} middleware must be a function\`);
    contribution.middleware = value.middleware as Middleware;
  }
  if (value.hooks !== undefined) {
    if (!isRecord(value.hooks)) throw new TypeError(\`\${where} hooks must be an object\`);
    const hooks: Record<string, unknown> = {};
    for (const key of Object.keys(value.hooks)) {
      if (!["onRequest", "onResponse", "onError", "onAfterError"].includes(key)) throw new Error(\`\${where} hooks has an unknown field "\${key}": known fields are onRequest, onResponse, onError, onAfterError\`);
      if (value.hooks[key] !== undefined && typeof value.hooks[key] !== "function") throw new TypeError(\`\${where} hooks.\${key} must be a function\`);
      hooks[key] = value.hooks[key];
    }
    contribution.hooks = hooks as DispatchHooks;
  }
  const hasHooks = contribution.hooks !== undefined && ["onRequest", "onResponse", "onError", "onAfterError"].some((key) => (contribution.hooks as Record<string, unknown>)[key] !== undefined);
  if (contribution.middleware === undefined && !hasHooks) throw new Error(\`\${where} must declare middleware, hooks, or both\`);
  return contribution;
}
export function composePluginHooks(pluginHooks: readonly (DispatchHooks | undefined)[], appHooks: DispatchHooks | null | undefined): DispatchHooks | null {
  const layers = [...pluginHooks, appHooks ?? undefined].filter((hooks): hooks is DispatchHooks => hooks !== undefined && ["onRequest", "onResponse", "onError", "onAfterError"].some((key) => (hooks as Record<string, unknown>)[key] !== undefined));
  if (layers.length === 0) return null;
  const composed: Record<string, unknown> = {};
  for (const name of ["onRequest", "onResponse", "onError", "onAfterError"]) {
    const fns = layers.map((hooks) => (hooks as Record<string, unknown>)[name]).filter((fn): fn is (...args: never[]) => void => typeof fn === "function");
    if (fns.length > 0) composed[name] = (...args: never[]): void => { for (const fn of fns) Reflect.apply(fn, undefined, args); };
  }
  return composed as DispatchHooks;
}
export function composePluginMiddleware(pluginMiddleware: readonly (Middleware | undefined)[], appMiddleware: Middleware | null | undefined): Middleware | null {
  const layers = [...pluginMiddleware, appMiddleware ?? undefined].filter((middleware): middleware is Middleware => middleware !== undefined);
  if (layers.length === 0) return null;
  return async (request, next) => {
    const run = async (index: number): Promise<Response> => {
      const layer = layers[index];
      if (layer === undefined) return next();
      let downstream: Promise<Response> | null = null;
      const response: unknown = await layer(request, async () => { downstream ??= run(index + 1); return downstream; });
      if (!(response instanceof Response)) throw new TypeError("middleware must return a Response: return next() or a Response of its own");
      return response;
    };
    return run(0);
  };
}
`;
}
export function frameworkShimSource(): string {
  return frameworkShimChunk0() + frameworkShimChunk1() + frameworkShimChunk2();
}
