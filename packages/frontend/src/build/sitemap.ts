function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderSitemapXml(site: string, paths: readonly string[]): string {
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];
  for (const path of paths) {
    lines.push("  <url>", `    <loc>${escapeXml(site + path)}</loc>`, "  </url>");
  }
  lines.push("</urlset>", "");
  return lines.join("\n");
}
