import { escapeXml } from "@kamski-js/frontend/internal/build";

export interface SitemapAlternate {
  locale: string;
  path: string;
}

export function renderSitemapXml(
  site: string,
  paths: readonly string[],
  alternatesByPath?: ReadonlyMap<string, readonly SitemapAlternate[]>,
): string {
  const hasAlternates =
    alternatesByPath !== undefined &&
    paths.some((path) => (alternatesByPath.get(path)?.length ?? 0) > 0);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    hasAlternates
      ? '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">'
      : '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];
  for (const path of paths) {
    lines.push("  <url>", `    <loc>${escapeXml(site + path)}</loc>`);
    for (const alternate of alternatesByPath?.get(path) ?? []) {
      lines.push(
        `    <xhtml:link rel="alternate" hreflang="${escapeXml(alternate.locale)}" href="${escapeXml(site + alternate.path)}"/>`,
      );
    }
    lines.push("  </url>");
  }
  lines.push("</urlset>", "");
  return lines.join("\n");
}
