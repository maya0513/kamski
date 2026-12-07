/**
 * サーバ描画とドキュメントの組み立て。
 *
 * 習った相手：Astro（ページはデフォルトで静的 HTML、JavaScript は
 * そのページの island のためだけに配信する）と Sol（SSR の統括と
 * asset/loader の配線はフレームワークの仕事で、コンポーネントは
 * 素のまま）。
 */
import { type VNode, h } from "preact";
import { renderToString } from "preact-render-to-string";
import {
  IslandContext,
  type IslandInfo,
  type IslandInstance,
  createIslandCollector,
} from "./island.ts";
import type { PageMeta } from "./manifest.ts";

export interface RenderedPage {
  bodyHtml: string;
  islands: IslandInstance[];
}

export interface RenderPageOptions {
  /** Island の同一性解決表（islands/ のファイルからビルドが作る）。 */
  islandInfo?: ReadonlyMap<object, IslandInfo>;
}

export function renderPage<P>(node: VNode<P>, options?: RenderPageOptions): RenderedPage {
  const info = options?.islandInfo,
    collector = createIslandCollector((definition) => info?.get(definition)),
    wrapped = h(IslandContext.Provider, { value: collector }, node),
    bodyHtml = renderToString(wrapped);
  return { bodyHtml, islands: collector.instances };
}

export interface DocumentOptions {
  title: string;
  lang?: string;
  page: RenderedPage;
  loaderSrc?: string;
  /**
   * CSR ナビゲーション用のスクリプト。island の有無とは独立に
   * 出力する（island のないページでも遷移の横取りが要るため）。
   * 実体は loader と同じ資産であり、有効化は loader 側の生成で決まる。
   */
  navigationSrc?: string;
  /** ページの meta export。タグへの固定対応は PageMeta の定義を参照。 */
  meta?: PageMeta;
}

export function renderDocument(options: DocumentOptions): string {
  const { page } = options,
    lang = options.lang ?? "en",
    lines: string[] = [
      "<!doctype html>",
      `<html lang="${escapeAttr(lang)}">`,
      "<head>",
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      `<title>${escapeText(options.title)}</title>`,
      ...metaLines(options),
      "</head>",
      "<body>",
      page.bodyHtml,
    ];
  if (page.islands.length > 0) {
    if (options.loaderSrc === undefined) {
      throw new Error("loaderSrc is required when the page has islands");
    }
    const payload = JSON.stringify(page.islands).replaceAll("</", String.raw`<\/`);
    lines.push(
      `<script type="application/json" data-kamski-payload>${payload}</script>`,
      `<script type="module" src="${escapeAttr(options.loaderSrc)}"></script>`,
    );
  }
  if (options.navigationSrc !== undefined) {
    lines.push(`<script type="module" src="${escapeAttr(options.navigationSrc)}"></script>`);
  }
  lines.push("</body>", "</html>", "");
  return lines.join("\n");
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
