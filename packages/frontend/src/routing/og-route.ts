import { splitLocalePath } from "@kamski-js/i18n";
import type { KamskiConfig } from "../config.ts";
import { ogImagePagePath, resolveOgImageOptions } from "../render/og-image.ts";
import { requireOgImageRenderer, type OgImageRenderer } from "../render/og-png.ts";
import type { Router } from "./router.ts";
import type { RuntimeRenderResult } from "./runtime-result.ts";

export interface OgImageRouteArgs {
  config: KamskiConfig;
  pages: Router<string>;
  pathname: string;
  renderPage(
    match: { pattern: string; params: Record<string, string | string[]> },
    pathname: string,
    request: Request,
  ): Promise<RuntimeRenderResult>;
  renderer: OgImageRenderer | undefined;
  request: Request;
}

export async function ogImageResponse(args: OgImageRouteArgs): Promise<Response | null> {
  const pagePath = ogImagePagePath(args.pathname);
  if (pagePath === null) {
    return null;
  }
  const split = args.config.i18n === undefined ? null : splitLocalePath(pagePath, args.config.i18n);
  if (args.config.i18n !== undefined && split === null) {
    return null;
  }
  const match = args.pages.match(split?.path ?? pagePath);
  if (match === null) {
    return null;
  }
  const pageRequest = new Request(new URL(pagePath, args.request.url), {
    headers: args.request.headers,
    method: "GET",
  });
  const outcome = await args.renderPage(match, pagePath, pageRequest);
  if (!("page" in outcome) && !("stream" in outcome)) {
    return null;
  }
  const { title, meta } = "page" in outcome ? outcome : outcome.stream;
  if ("stream" in outcome) {
    await outcome.stream.body.return([]);
  }
  const options = resolveOgImageOptions(title, meta, args.config.site);
  if (options === undefined) {
    return null;
  }
  const png = await requireOgImageRenderer(args.renderer, pagePath)(options);
  return new Response(new Uint8Array(png), {
    headers: {
      "cache-control": "public, max-age=3600",
      "content-type": "image/png",
    },
    status: 200,
  });
}
