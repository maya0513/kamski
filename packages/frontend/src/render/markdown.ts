import { marked } from "marked";
import { h, type ComponentChildren, type ComponentType } from "preact";
import { isRecord } from "../config-helpers.ts";
import { notFound } from "../routing/load.ts";
import { assertPageMeta, type PageMeta } from "../routing/page-meta.ts";
import type { NavigationMode, RenderMode } from "../routing/page-declaration.ts";
import { assertPrefetchValue, type PrefetchDeclaration } from "../routing/prefetch.ts";
import { renderDirectives, type DirectiveRegistry } from "./directives.ts";
import { parseFrontmatter } from "./frontmatter.ts";

export { parseFrontmatter, type FrontmatterResult } from "./frontmatter.ts";

const DANGEROUS_PAIRED = [
  "script",
  "style",
  "iframe",
  "object",
  "form",
  "textarea",
  "select",
  "button",
  "noscript",
  "template",
  "svg",
  "math",
];
const DANGEROUS_SINGLE = ["input", "link", "meta", "base", "embed", "frame", "frameset"];

function sanitizeMarkdownHtml(html: string): string {
  let result = html;
  for (const tag of DANGEROUS_PAIRED) {
    result = result.replaceAll(
      new RegExp(`<${tag}(?:\\s[^>]*)?>[\\s\\S]*?</${tag}\\s*>`, "giu"),
      "",
    );
    result = result.replaceAll(new RegExp(`</?${tag}(?:\\s[^>]*)?/?>`, "giu"), "");
  }
  for (const tag of DANGEROUS_SINGLE) {
    result = result.replaceAll(new RegExp(`</?${tag}(?:\\s[^>]*)?/?>`, "giu"), "");
  }
  result = result.replaceAll(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/giu, "");
  result = result.replaceAll(
    /\s+(?:href|src|action|xlink:href)\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text)[^']*'|(?:javascript|vbscript):[^\s>]*)/giu,
    "",
  );
  return result;
}

const CACHE_MAX_ENTRIES = 512;
const CACHE_MAX_SIZE = 2_097_152;
const cache = new Map<string, { cost: number; html: string }>();
let cacheSize = 0;

function entryCost(body: string): number {
  return body.length + 4;
}

export function clearMarkdownRenderCache(): void {
  cache.clear();
  cacheSize = 0;
}

export function markdownRenderCacheSize(): number {
  return cache.size;
}

export interface RenderMarkdownOptions {
  directives?: DirectiveRegistry | undefined;
  source?: string | undefined;
}

export function renderMarkdown(body: string, options: RenderMarkdownOptions = {}): string {
  const key = `${options.directives?.version ?? "none"}\0${body}`;
  const cached = cache.get(key);
  if (cached !== undefined) {
    cache.delete(key);
    cache.set(key, cached);
    return cached.html;
  }
  const html = renderDirectives(body, {
      registry: options.directives,
      renderChunk: (chunk) => sanitizeMarkdownHtml(marked.parse(chunk, { async: false })),
      source: options.source ?? "markdown",
    }),
    cost = entryCost(body);
  if (cost <= CACHE_MAX_SIZE) {
    cache.set(key, { cost, html });
    cacheSize += cost;
    while (cache.size > CACHE_MAX_ENTRIES || cacheSize > CACHE_MAX_SIZE) {
      const oldest = cache.keys().next().value as string;
      cacheSize -= (cache.get(oldest) as { cost: number }).cost;
      cache.delete(oldest);
    }
  }
  return html;
}

export interface MarkdownRouteModule {
  data: Record<string, unknown>;
  default: ComponentType<Record<string, unknown>>;
  load?: ((context: { locale: string }) => Promise<unknown>) | undefined;
  meta?: PageMeta | ((props: Record<string, unknown>) => PageMeta | undefined);
  navigation?: NavigationMode | undefined;
  prefetch?: PrefetchDeclaration | undefined;
  render?: RenderMode | undefined;
  title?: string | ((props: Record<string, unknown>) => string) | undefined;
}

function routeError(message: string, file: string | undefined, type = false): never {
  const where = file ?? "frontmatter";
  if (type) {
    throw new TypeError(`frontmatter: ${message} (${where})`);
  }
  throw new Error(`frontmatter: ${message} (${where})`);
}

function markdownRender(
  data: Record<string, unknown>,
  file: string | undefined,
): RenderMode | undefined {
  if (data.render === undefined) {
    return undefined;
  }
  if (data.render === "client") {
    routeError('render "client" is not available for markdown pages', file);
  }
  if (data.render !== "static" && data.render !== "server") {
    routeError('render must be "static" or "server"', file, true);
  }
  return data.render;
}

function markdownNavigation(
  data: Record<string, unknown>,
  file: string | undefined,
): NavigationMode | undefined {
  if (data.navigation === undefined) {
    return undefined;
  }
  if (data.navigation === "client") {
    routeError(
      'navigation "client" is no longer supported: declare navigation "swap" instead',
      file,
    );
  }
  if (data.navigation !== "document" && data.navigation !== "swap") {
    routeError('navigation must be "document" or "swap" for a markdown page', file, true);
  }
  return data.navigation;
}

function markdownPrefetch(
  data: Record<string, unknown>,
  navigation: NavigationMode | undefined,
  file: string | undefined,
): PrefetchDeclaration | undefined {
  if (data.prefetch === undefined) {
    return undefined;
  }
  if (navigation !== "swap") {
    routeError(
      "prefetch on a markdown page requires navigation: swap beside the prefetch declaration",
      file,
    );
  }
  return assertPrefetchValue(file ?? "frontmatter", data.prefetch);
}

function markdownTitle(
  data: Record<string, unknown>,
  file: string | undefined,
): string | undefined {
  if (data.title === undefined) {
    return undefined;
  }
  if (typeof data.title !== "string") {
    routeError("title must be a string", file, true);
  }
  return data.title;
}

function markdownMeta(
  data: Record<string, unknown>,
  file: string | undefined,
): PageMeta | undefined {
  if (data.meta === undefined) {
    return undefined;
  }
  if (!isRecord(data.meta)) {
    routeError("meta must be an object", file, true);
  }
  return assertPageMeta(data.meta, "frontmatter:");
}

export function markdownRoute(
  source: string,
  file?: string,
  directives?: DirectiveRegistry,
): MarkdownRouteModule {
  const { body, data } = parseFrontmatter(source, file);
  if (data.trust === undefined || typeof data.trust !== "string") {
    routeError("declare trust: author in the frontmatter of a markdown page", file);
  }
  if (data.trust !== "author") {
    routeError("trust must be author in the frontmatter of a markdown page", file);
  }
  if (Object.hasOwn(data, "mode")) {
    routeError('mode is no longer supported: declare render: "static" or "server" instead', file);
  }
  if (Object.hasOwn(data, "prerender")) {
    routeError(
      'prerender is no longer supported: declare render: "static" or "server" instead',
      file,
    );
  }
  const render = markdownRender(data, file),
    navigation = markdownNavigation(data, file),
    title = markdownTitle(data, file),
    meta = markdownMeta(data, file),
    prefetch = markdownPrefetch(data, navigation, file),
    html = renderMarkdown(body, { directives, source: file });
  function MarkdownPage(): ComponentChildren {
    return h("div", { dangerouslySetInnerHTML: { __html: html } });
  }
  return {
    data,
    default: MarkdownPage,
    ...(meta === undefined ? {} : { meta }),
    ...(navigation === undefined ? {} : { navigation }),
    ...(prefetch === undefined ? {} : { prefetch }),
    ...(render === undefined ? {} : { render }),
    ...(title === undefined ? {} : { title }),
  };
}

export interface LocalizedMarkdownSource {
  file: string;
  locale: string;
  source: string;
}

export function localizedMarkdownRoute(
  sources: readonly LocalizedMarkdownSource[],
  options: { defaultLocale: string; missingContent: "fallback" | "notFound" },
  directives?: DirectiveRegistry,
): MarkdownRouteModule {
  if (sources.length === 0) {
    throw new Error("localized markdown page declares no locale files");
  }
  const modules = sources.map((entry) => ({
      file: entry.file,
      locale: entry.locale,
      mod: markdownRoute(entry.source, entry.file, directives),
    })),
    files = sources.map((entry) => entry.file).join(", "),
    renders = new Set(modules.map((entry) => entry.mod.render ?? "static")),
    navigations = new Set(modules.map((entry) => entry.mod.navigation)),
    prefetches = new Set(
      modules.map((entry) =>
        entry.mod.prefetch === undefined ? "" : JSON.stringify(entry.mod.prefetch),
      ),
    );
  if (renders.size > 1) {
    throw new Error(
      `localized markdown page ${files} declares different render values per locale: declare the same render in every locale file`,
    );
  }
  if (navigations.size > 1) {
    throw new Error(
      `localized markdown page ${files} declares different navigation values per locale: declare the same navigation in every locale file`,
    );
  }
  if (prefetches.size > 1) {
    throw new Error(
      `localized markdown page ${files} declares different prefetch values per locale: declare the same prefetch in every locale file`,
    );
  }
  const fallback = modules.find((entry) => entry.locale === options.defaultLocale) ?? modules[0],
    pick = (locale: unknown): MarkdownRouteModule => {
      const found = modules.find((entry) => entry.locale === locale);
      if (found !== undefined) {
        return found.mod;
      }
      return (fallback as { mod: MarkdownRouteModule }).mod;
    },
    anyTitle = modules.some((entry) => entry.mod.title !== undefined),
    anyMeta = modules.some((entry) => entry.mod.meta !== undefined),
    navigation = modules[0]?.mod.navigation,
    prefetch = modules[0]?.mod.prefetch;
  function LocalizedPage(props: Record<string, unknown>): ComponentChildren {
    const mod = pick(props.locale);
    return h(mod.default, props);
  }
  return {
    data: (fallback as { mod: MarkdownRouteModule }).mod.data,
    default: LocalizedPage,
    load: async (context): Promise<Record<string, never> | ReturnType<typeof notFound>> => {
      await Promise.resolve();
      const found = modules.some((entry) => entry.locale === context.locale);
      return found || options.missingContent === "fallback" ? {} : notFound();
    },
    ...(anyMeta
      ? {
          meta: (props: Record<string, unknown>) => pick(props.locale).meta as PageMeta | undefined,
        }
      : {}),
    ...(navigation === undefined ? {} : { navigation }),
    ...(prefetch === undefined ? {} : { prefetch }),
    render: [...renders][0],
    ...(anyTitle
      ? {
          title: (props: Record<string, unknown>) =>
            (pick(props.locale).title as string | undefined) ?? "",
        }
      : {}),
  };
}
