import { h, type ComponentChildren } from "preact";
import { renderToString } from "preact-render-to-string";
import { escapeAttr, escapeText } from "../escape.ts";
import type { PwaConfig } from "../config-pwa.ts";
import type { PageMeta } from "../routing/page-meta.ts";
import { ImageContext, type ImageManifest } from "./image.ts";
import {
  createIslandCollector,
  IslandCollectorContext,
  type IslandDefinitionLike,
  type IslandInfo,
  type IslandInstance,
} from "./island.ts";
import { metaHead } from "./meta-head.ts";
import { ClientEnvContext, type ClientEnvValues } from "../client/client-env.ts";

export { escapeAttr, escapeText } from "../escape.ts";
export type { IslandInstance } from "./island.ts";

export interface RenderedPage {
  bodyHtml: string;
  islands: IslandInstance[];
}

export interface RenderPageOptions {
  clientEnv?: ClientEnvValues | undefined;
  imageManifest?: ImageManifest | undefined;
  islandInfo?: Map<object, IslandInfo> | undefined;
}

export function renderPage(node: ComponentChildren, options: RenderPageOptions = {}): RenderedPage {
  const collector = createIslandCollector((definition: IslandDefinitionLike) =>
      options.islandInfo?.get(definition),
    ),
    tree = h(
      ClientEnvContext.Provider,
      { value: options.clientEnv ?? null },
      h(
        IslandCollectorContext.Provider,
        { value: collector },
        h(ImageContext.Provider, { value: options.imageManifest ?? null }, node),
      ),
    );
  return { bodyHtml: renderToString(tree), islands: collector.instances };
}

export interface DocumentAlternate {
  href: string;
  locale: string;
}

export interface DocumentOptions {
  alternates?: readonly DocumentAlternate[] | undefined;
  clientEnv?: ClientEnvValues | undefined;
  clientPage?: boolean | undefined;
  defaultAlternateHref?: string | undefined;
  lang?: string | undefined;
  loaderSrc?: string | undefined;
  meta?: PageMeta | undefined;
  navigationSrc?: string | undefined;
  page: RenderedPage;
  pathname?: string | undefined;
  pwa?: Pick<PwaConfig, "themeColor"> | undefined;
  scriptNonce?: string | undefined;
  site?: string | undefined;
  stylesheets?: readonly string[] | undefined;
  title: string;
}

export function documentHead(options: Omit<DocumentOptions, "page">): string {
  const lines = [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    `<title>${escapeText(options.title)}</title>`,
  ];
  const meta = metaHead({
    meta: options.meta,
    pathname: options.pathname,
    site: options.site,
    title: options.title,
  });
  if (meta !== "") {
    lines.push(meta.replace(/\n$/u, ""));
  }
  for (const alternate of options.alternates ?? []) {
    lines.push(
      `<link rel="alternate" hreflang="${escapeAttr(alternate.locale)}" href="${escapeAttr(alternate.href)}">`,
    );
  }
  if (options.defaultAlternateHref !== undefined) {
    lines.push(
      `<link rel="alternate" hreflang="x-default" href="${escapeAttr(options.defaultAlternateHref)}">`,
    );
  }
  if (options.pwa !== undefined) {
    lines.push(
      '<link rel="manifest" href="/manifest.webmanifest">',
      `<meta name="theme-color" content="${escapeAttr(options.pwa.themeColor)}">`,
    );
  }
  for (const stylesheet of options.stylesheets ?? []) {
    lines.push(`<link rel="stylesheet" href="${escapeAttr(stylesheet)}">`);
  }
  return `${lines.join("\n")}\n`;
}

function nonceAttr(options: DocumentOptions): string {
  return options.scriptNonce === undefined ? "" : ` nonce="${escapeAttr(options.scriptNonce)}"`;
}

export function documentTail(options: DocumentOptions): string {
  const lines: string[] = [];
  if (options.clientEnv !== undefined && Object.keys(options.clientEnv).length > 0) {
    const payload = JSON.stringify(options.clientEnv).replaceAll("<", String.raw`\u003c`);
    lines.push(
      `<script type="application/json" data-kamski-env${nonceAttr(options)}>${payload}</script>`,
    );
  }
  if (options.page.islands.length > 0) {
    if (options.loaderSrc === undefined) {
      throw new Error("loaderSrc is required when the page has islands");
    }
    const payload = JSON.stringify(options.page.islands).replaceAll("<", String.raw`\u003c`);
    lines.push(
      `<script type="application/json" data-kamski-payload${nonceAttr(options)}>${payload}</script>`,
      `<script type="module" src="${escapeAttr(options.loaderSrc)}"${nonceAttr(options)}></script>`,
    );
  } else if (options.clientPage === true) {
    if (options.loaderSrc === undefined) {
      throw new Error("loaderSrc is required when the page renders in the browser");
    }
    lines.push(
      `<script type="module" src="${escapeAttr(options.loaderSrc)}"${nonceAttr(options)}></script>`,
    );
  }
  if (options.navigationSrc !== undefined) {
    lines.push(
      `<script type="module" src="${escapeAttr(options.navigationSrc)}"${nonceAttr(options)}></script>`,
    );
  }
  if (options.pwa !== undefined) {
    lines.push(`<script src="/kamski-sw-register.js"${nonceAttr(options)}></script>`);
  }
  return lines.length === 0 ? "" : `${lines.join("\n")}\n`;
}

export interface DocumentParts {
  head: string;
  tail: string;
}

export function documentParts(options: DocumentOptions): DocumentParts {
  const lang = options.lang ?? "en",
    tail = documentTail(options);
  return {
    head: `<!doctype html>\n<html lang="${escapeAttr(lang)}">\n<head>\n${documentHead(options)}</head>\n<body>\n`,
    tail: `\n${tail}</body>\n</html>\n`,
  };
}

export function renderDocument(options: DocumentOptions): string {
  const parts = documentParts(options);
  return parts.head + options.page.bodyHtml + parts.tail;
}
