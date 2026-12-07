import { type VNode, h } from "preact";
import { renderToString } from "preact-render-to-string";
import { ImageContext, type ImageManifest } from "./image.ts";
import {
  IslandContext,
  type IslandInfo,
  type IslandInstance,
  createIslandCollector,
} from "./island.ts";
import type { PageMeta } from "../routing/manifest.ts";

export interface RenderedPage {
  bodyHtml: string;
  islands: IslandInstance[];
}

export interface RenderPageOptions {
  islandInfo?: ReadonlyMap<object, IslandInfo>;
  imageManifest?: ImageManifest;
}

const EMPTY_IMAGE_MANIFEST: ImageManifest = {};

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
  navigationSrc?: string;
  meta?: PageMeta;
}

export interface DocumentParts {
  head: string;
  tail: string;
}

export function documentParts(options: DocumentOptions): DocumentParts {
  const { page } = options,
    lang = options.lang ?? "en",
    headLines: string[] = [
      "<!doctype html>",
      `<html lang="${escapeAttr(lang)}">`,
      "<head>",
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      `<title>${escapeText(options.title)}</title>`,
      ...metaLines(options),
      "</head>",
      "<body>",
    ],
    tailLines: string[] = [];
  if (page.islands.length > 0) {
    if (options.loaderSrc === undefined) {
      throw new Error("loaderSrc is required when the page has islands");
    }
    const payload = JSON.stringify(page.islands).replaceAll("</", String.raw`<\/`);
    tailLines.push(
      `<script type="application/json" data-kamski-payload>${payload}</script>`,
      `<script type="module" src="${escapeAttr(options.loaderSrc)}"></script>`,
    );
  }
  if (options.navigationSrc !== undefined) {
    tailLines.push(`<script type="module" src="${escapeAttr(options.navigationSrc)}"></script>`);
  }
  tailLines.push("</body>", "</html>", "");
  return { head: `${headLines.join("\n")}\n`, tail: `\n${tailLines.join("\n")}` };
}

export function renderDocument(options: DocumentOptions): string {
  const parts = documentParts(options);
  return parts.head + options.page.bodyHtml + parts.tail;
}

function metaLines(options: DocumentOptions): string[] {
  if (options.meta === undefined) {
    return [];
  }
  const lines: string[] = [`<meta property="og:title" content="${escapeAttr(options.title)}">`];
  if (options.meta.description !== undefined) {
    lines.push(
      `<meta name="description" content="${escapeAttr(options.meta.description)}">`,
      `<meta property="og:description" content="${escapeAttr(options.meta.description)}">`,
    );
  }
  if (options.meta.image !== undefined) {
    lines.push(`<meta property="og:image" content="${escapeAttr(options.meta.image)}">`);
  }
  return lines;
}

export function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function escapeAttr(text: string): string {
  return escapeText(text).replaceAll('"', "&quot;");
}
