import { marked } from "marked";
import { h, type ComponentType } from "preact";
import { notFound } from "../routing/load.ts";
import { assertPageMeta, type PageMeta, type RouteModule } from "../routing/manifest.ts";

import { parseFrontmatter } from "./frontmatter.ts";

export { parseFrontmatter, type Frontmatter } from "./frontmatter.ts";

const UNSAFE_HTML =
  /<(?:script|style|iframe|object|embed|form|base|meta|link|input|button)\b|\son\w+\s*=|\s(?:href|src|action)\s*=\s*(?:"\s*(?:javascript|data|vbscript):|'\s*(?:javascript|data|vbscript):)/iu;

const RENDER_CACHE_MAX_ENTRIES = 512;
const RENDER_CACHE_MAX_CHARS = 4_194_304;

interface RenderCacheEntry {
  html: string;
  chars: number;
  order: number;
}

const renderCache = new Map<string, RenderCacheEntry>();
let renderCacheChars = 0;
let orderKeys: string[] = [];
let orderSeqs: number[] = [];
let orderHead = 0;
let nextOrder = 0;

export function markdownRenderCacheSize(): number {
  return renderCache.size;
}

export function clearMarkdownRenderCache(): void {
  renderCache.clear();
  renderCacheChars = 0;
  orderKeys = [];
  orderSeqs = [];
  orderHead = 0;
}

function recordOrder(body: string, order: number): void {
  orderKeys.push(body);
  orderSeqs.push(order);
  if (orderKeys.length > 8192) {
    const live = [...renderCache].toSorted((a, b) => a[1].order - b[1].order);
    orderKeys = live.map(([liveBody]) => liveBody);
    orderSeqs = live.map(([, entry]) => entry.order);
    orderHead = 0;
  } else if (orderHead >= 1024 && orderHead * 2 >= orderKeys.length) {
    orderKeys = orderKeys.slice(orderHead);
    orderSeqs = orderSeqs.slice(orderHead);
    orderHead = 0;
  }
}

function evictOldestRendered(): void {
  while (orderHead < orderKeys.length) {
    const body = orderKeys[orderHead] as string,
      order = orderSeqs[orderHead] as number;
    orderHead += 1;
    const entry = renderCache.get(body);
    if (entry?.order === order) {
      renderCache.delete(body);
      renderCacheChars -= entry.chars;
      return;
    }
  }
}

function cacheRendered(body: string, html: string): void {
  const chars = body.length + html.length;
  if (chars > RENDER_CACHE_MAX_CHARS) {
    return;
  }
  const order = nextOrder;
  nextOrder += 1;
  renderCache.set(body, { chars, html, order });
  recordOrder(body, order);
  renderCacheChars += chars;
  while (renderCache.size > RENDER_CACHE_MAX_ENTRIES || renderCacheChars > RENDER_CACHE_MAX_CHARS) {
    evictOldestRendered();
  }
}

export function renderMarkdown(body: string): string {
  const cached = renderCache.get(body);
  if (cached !== undefined) {
    const order = nextOrder;
    nextOrder += 1;
    cached.order = order;
    recordOrder(body, order);
    return cached.html;
  }
  const parsed = marked.parse(body, { async: false });
  const html = UNSAFE_HTML.test(parsed) ? sanitizeMarkdownHtml(parsed) : parsed;
  cacheRendered(body, html);
  return html;
}

function sanitizeMarkdownHtml(html: string): string {
  return html
    .replaceAll(
      /<(?<tag>script|style|iframe|object|embed|form|base|meta|link)\b[^>]*>[\s\S]*?<\/\k<tag>\s*>/giu,
      "",
    )
    .replaceAll(
      /<(?:script|style|iframe|object|embed|form|base|meta|link|input|button)\b[^>]*\/?>/giu,
      "",
    )
    .replaceAll(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/giu, "")
    .replaceAll(
      /\s(?:href|src|action)\s*=\s*(?:"\s*(?:javascript|data|vbscript):[^"]*"|'\s*(?:javascript|data|vbscript):[^']*')/giu,
      "",
    );
}

export interface MarkdownRouteModule extends RouteModule {
  title?: string;
  meta?: PageMeta;
  data: Record<string, unknown>;
}

export function markdownRoute(source: string, file?: string): MarkdownRouteModule {
  const { data, body } = parseFrontmatter(source, file);
  if (data.trust !== "author") {
    if (typeof data.trust !== "string") {
      throw new TypeError(
        `frontmatter: declare trust: author: a markdown page is author-trusted content, and the declaration states that trust (${whereOf(file)})`,
      );
    }
    throw new Error(
      `frontmatter: trust must be author: a markdown page is author-trusted content, and the declaration states that trust (${whereOf(file)})`,
    );
  }
  const html = renderMarkdown(body);
  const MarkdownPage: ComponentType<Record<string, unknown>> = () =>
    h("div", { dangerouslySetInnerHTML: { __html: html } });
  const mod: MarkdownRouteModule = { data, default: MarkdownPage };
  if (data.title !== undefined) {
    if (typeof data.title !== "string") {
      throw new TypeError(`frontmatter: title must be a string (${whereOf(file)})`);
    }
    mod.title = data.title;
  }
  if (data.meta !== undefined) {
    mod.meta = assertPageMeta(data.meta, "frontmatter:", ` (${whereOf(file)})`);
  }
  if (data.prerender !== undefined || data.mode !== undefined) {
    throw new Error(
      `frontmatter: ${data.mode === undefined ? "prerender" : "mode"} is no longer supported; declare render instead (${whereOf(file)})`,
    );
  }
  if (data.render !== undefined) {
    if (typeof data.render !== "string") {
      throw new TypeError(`frontmatter: render must be "static" or "server" (${whereOf(file)})`);
    }
    if (data.render === "client") {
      throw new Error(
        `frontmatter: render "client" is not available for markdown pages; a markdown page renders at build time or on the server (${whereOf(file)})`,
      );
    }
    if (data.render !== "static" && data.render !== "server") {
      throw new Error(`frontmatter: render must be "static" or "server" (${whereOf(file)})`);
    }
    mod.render = data.render;
  }
  if (data.navigation !== undefined) {
    if (typeof data.navigation !== "string") {
      throw new TypeError(
        `frontmatter: navigation must be "document" or "swap" for a markdown page (${whereOf(file)})`,
      );
    }
    if (data.navigation !== "document" && data.navigation !== "swap") {
      throw new Error(
        data.navigation === "client"
          ? `frontmatter: navigation "client" is no longer supported: declare navigation "swap" instead (${whereOf(file)})`
          : `frontmatter: navigation must be "document" or "swap" for a markdown page (${whereOf(file)})`,
      );
    }
    mod.navigation = data.navigation;
  }
  return mod;
}

function whereOf(file: string | undefined): string {
  return file ?? "frontmatter";
}

export interface LocalizedMarkdownSource {
  locale: string;
  source: string;
  file: string;
}

export function localizedMarkdownRoute(
  sources: readonly LocalizedMarkdownSource[],
  options: { defaultLocale: string; missingContent: "notFound" | "fallback" },
): RouteModule {
  const byLocale = new Map<string, MarkdownRouteModule>();
  for (const entry of sources) {
    byLocale.set(entry.locale, markdownRoute(entry.source, entry.file));
  }
  const renders = new Set([...byLocale.values()].map((entry) => entry.render ?? "static"));
  if (renders.size > 1) {
    throw new Error(
      `localized markdown page ${sources.map((entry) => entry.file).join(", ")} declares different render values per locale: declare the same render in every locale file`,
    );
  }
  const navigations = new Set([...byLocale.values()].map((entry) => entry.navigation));
  if (navigations.size > 1) {
    throw new Error(
      `localized markdown page ${sources.map((entry) => entry.file).join(", ")} declares different navigation values per locale: declare the same navigation in every locale file`,
    );
  }
  const pick = (locale: unknown): MarkdownRouteModule | undefined =>
    (typeof locale === "string" ? byLocale.get(locale) : undefined) ??
    (options.missingContent === "fallback" ? byLocale.get(options.defaultLocale) : undefined);
  const [first] = sources;
  if (first === undefined) {
    throw new Error("localized markdown page declares no locale files");
  }
  const fallback: MarkdownRouteModule =
    byLocale.get(options.defaultLocale) ?? markdownRoute(first.source, first.file);
  const LocalizedMarkdownPage: ComponentType<Record<string, unknown>> = (props) => {
    const entry = pick(props.locale) ?? fallback;
    return h(entry.default, props);
  };
  const render: "static" | "server" = renders.has("server") ? "server" : "static";
  const mod: RouteModule = {
    data: fallback.data,
    default: LocalizedMarkdownPage,
    load: ({ locale }: { locale: string }) => (pick(locale) === undefined ? notFound() : {}),
    ...(fallback.navigation === undefined ? {} : { navigation: fallback.navigation }),
    render,
  };
  if ([...byLocale.values()].some((entry) => entry.title !== undefined)) {
    mod.title = (props): string => (pick(props.locale) ?? fallback).title ?? "";
  }
  if ([...byLocale.values()].some((entry) => entry.meta !== undefined)) {
    mod.meta = (props): PageMeta | undefined => (pick(props.locale) ?? fallback).meta;
  }
  return mod;
}
