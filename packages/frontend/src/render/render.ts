import { type VNode, h } from "preact";
import { renderToString } from "preact-render-to-string";
import { EMPTY_IMAGE_MANIFEST, ImageContext, type ImageManifest } from "./image.ts";
import {
  IslandContext,
  type IslandInfo,
  type IslandInstance,
  createIslandCollector,
} from "./island.ts";
import type { PageMeta } from "../routing/manifest.ts";
import { metaHead } from "./meta-head.ts";
import { escapeAttr, escapeText } from "../escape.ts";

export { escapeAttr, escapeText } from "../escape.ts";

export interface RenderedPage {
  bodyHtml: string;
  islands: IslandInstance[];
}

export interface RenderPageOptions {
  islandInfo?: ReadonlyMap<object, IslandInfo>;
  imageManifest?: ImageManifest;
}

export function renderPage<P>(node: VNode<P>, options?: RenderPageOptions): RenderedPage {
  const info = options?.islandInfo,
    collector = createIslandCollector((definition) => info?.get(definition)),
    wrapped = h(
      IslandContext.Provider,
      { value: collector },
      h(ImageContext.Provider, { value: options?.imageManifest ?? EMPTY_IMAGE_MANIFEST }, node),
    ),
    bodyHtml = renderToString(wrapped);
  return { bodyHtml, islands: collector.instances };
}

export interface DocumentOptions {
  title: string;
  lang?: string;
  page: RenderedPage;
  loaderSrc?: string;
  stylesheets?: readonly string[] | undefined;
  navigationSrc?: string | undefined;
  clientPage?: boolean | undefined;
  meta?: PageMeta | undefined;
  pathname?: string | undefined;
  site?: string | undefined;
  pwa?: { themeColor: string } | undefined;
  scriptNonce?: string | undefined;
  alternates?: readonly { locale: string; href: string }[] | undefined;
  defaultAlternateHref?: string | undefined;
}

export interface DocumentParts {
  head: string;
  tail: string;
}

export function documentHead(options: Omit<DocumentOptions, "page">): string {
  let head =
    `<!doctype html>\n<html lang="${escapeAttr(options.lang ?? "en")}">\n<head>\n` +
    `<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n` +
    `<title>${escapeText(options.title)}</title>\n`;
  head += metaHead({
    meta: options.meta,
    pathname: options.pathname,
    site: options.site,
    title: options.title,
  });
  if (options.pwa !== undefined) {
    head +=
      '<link rel="manifest" href="/manifest.webmanifest">\n' +
      `<meta name="theme-color" content="${escapeAttr(options.pwa.themeColor)}">\n`;
  }
  for (const stylesheet of options.stylesheets ?? []) {
    head += `<link rel="stylesheet" href="${escapeAttr(stylesheet)}">\n`;
  }
  for (const alternate of options.alternates ?? []) {
    head += `<link rel="alternate" hreflang="${escapeAttr(alternate.locale)}" href="${escapeAttr(alternate.href)}">\n`;
  }
  if (options.defaultAlternateHref !== undefined) {
    head += `<link rel="alternate" hreflang="x-default" href="${escapeAttr(options.defaultAlternateHref)}">\n`;
  }
  head += "</head>\n<body>\n";
  return head;
}

export function documentTail(options: DocumentOptions): string {
  const { page } = options,
    nonce = options.scriptNonce === undefined ? "" : ` nonce="${escapeAttr(options.scriptNonce)}"`;
  let tail = "\n";
  if (page.islands.length > 0 || options.clientPage === true) {
    if (options.loaderSrc === undefined) {
      throw new Error(
        page.islands.length > 0
          ? "loaderSrc is required when the page has islands"
          : "loaderSrc is required when the page renders in the browser",
      );
    }
    if (page.islands.length > 0) {
      const serialized = JSON.stringify(page.islands),
        payload = serialized.includes("<")
          ? serialized.replaceAll("<", String.raw`\u003c`)
          : serialized;
      tail += `<script type="application/json" data-kamski-payload${nonce}>${payload}</script>\n`;
    }
    tail += `<script type="module" src="${escapeAttr(options.loaderSrc)}"${nonce}></script>\n`;
  }
  if (options.pwa !== undefined) {
    tail += `<script type="module" src="/kamski-sw-register.js"${nonce}></script>\n`;
  }
  if (options.navigationSrc !== undefined) {
    tail += `<script type="module" src="${escapeAttr(options.navigationSrc)}"${nonce}></script>\n`;
  }
  tail += "</body>\n</html>\n";
  return tail;
}

export function documentParts(options: DocumentOptions): DocumentParts {
  return { head: documentHead(options), tail: documentTail(options) };
}

export function renderDocument(options: DocumentOptions): string {
  const parts = documentParts(options);
  return parts.head + options.page.bodyHtml + parts.tail;
}
