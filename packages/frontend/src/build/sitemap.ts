/**
 * Sitemap の生成：ビルド時に、プリレンダリングされたルートの
 * 具体パスから sitemap.xml を組み立てる純粋関数。
 *
 * 基底 URL は設定の site（絶対 URL）が正本であり、サイトマップは
 * 絶対 URL の一覧でなければならないという sitemap.org の規約に
 * 合わせる。対象は静的出力されたパスだけであり、prerender = false
 * の実行時ページや 404／500 は含めない（ビルド側が振り分ける）。
 */

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * 基底 URL と具体パスの列から sitemap.xml の文字列を組み立てる。
 * 基底 URL の末尾スラッシュは呼び出し側（設定の解決）で取り除いて
 * あることが前提で、パスは "/" 始まりであること。
 */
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
