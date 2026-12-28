import type { KamskiConfig } from "../config.ts";
import { firstPathSegment } from "../escape.ts";
import { ogImagePagePath, resolveOgImageOptions } from "../render/og-image.ts";
import { requireOgImageRenderer, type OgImageRenderer } from "../render/og-png.ts";
import type { Router, RouterMatch } from "./router.ts";
import type { PageMeta } from "./page-meta.ts";
import type { RuntimeResult } from "./runtime-result.ts";

function renderedMeta(
  outcome: RuntimeResult,
): { meta: PageMeta | undefined; title: string } | null {
  if ("page" in outcome) {
    return { meta: outcome.meta, title: outcome.title };
  }
  if ("stream" in outcome) {
    return { meta: outcome.stream.meta, title: outcome.stream.title };
  }
  return null;
}

export async function ogImageResponse(args: {
  config: KamskiConfig;
  pages: Router<string>;
  pathname: string;
  renderPage(
    match: RouterMatch<string>,
    pagePath: string,
    request: Request,
  ): Promise<RuntimeResult>;
  renderer: OgImageRenderer | undefined;
  request: Request;
}): Promise<Response | null> {
  const pagePath = ogImagePagePath(args.pathname);
  if (pagePath === null) {
    return null;
  }
  let routePath = pagePath;
  const { i18n } = args.config;
  if (i18n !== undefined) {
    const first = firstPathSegment(pagePath);
    if (i18n.locales.includes(first)) {
      routePath = pagePath.slice(first.length + 1) || "/";
    } else if (i18n.prefixDefaultLocale) {
      return null;
    }
  }
  const match = args.pages.match(routePath);
  if (match === null) {
    return null;
  }
  const outcome = await args.renderPage(match, routePath, args.request);
  const rendered = renderedMeta(outcome);
  if (rendered === null) {
    return null;
  }
  const options = resolveOgImageOptions(rendered.title, rendered.meta, args.config.site);
  if (options === undefined) {
    return null;
  }
  const renderer = requireOgImageRenderer(args.renderer, pagePath),
    png = await renderer(options);
  return new Response(new Uint8Array(png), {
    headers: {
      "cache-control": "public, max-age=3600",
      "content-type": "image/png",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
    },
    status: 200,
  });
}
