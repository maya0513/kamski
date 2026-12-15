import type { PageMeta } from "../routing/manifest.ts";
import { ogImageDataUri } from "./og-image.ts";

export function escapeText(text: string): string {
  if (!text.includes("&") && !text.includes("<") && !text.includes(">")) {
    return text;
  }
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export function escapeAttr(text: string): string {
  const escaped = escapeText(text);
  return escaped.includes('"') ? escaped.replaceAll('"', "&quot;") : escaped;
}

function absoluteUrl(value: string, site: string | undefined): string | undefined {
  if (/^https?:\/\//u.test(value)) {
    return value;
  }
  if (value.startsWith("/") && !value.startsWith("//")) {
    return site === undefined ? value : `${site.replace(/\/+$/u, "")}${value}`;
  }
  return undefined;
}

function structuredDataScript(data: NonNullable<PageMeta["structuredData"]>): string {
  const items = Array.isArray(data) ? data : [data];
  return items
    .map((item) => {
      const withContext =
        item["@context"] === undefined ? { "@context": "https://schema.org", ...item } : item;
      const json = JSON.stringify(withContext).replaceAll("<", String.raw`\u003c`);
      return `<script type="application/ld+json">${json}</script>\n`;
    })
    .join("");
}

export function metaHead(
  title: string,
  meta: PageMeta | undefined,
  site: string | undefined,
): string {
  if (meta === undefined) {
    return "";
  }
  let head = `<meta property="og:title" content="${escapeAttr(title)}">\n`;
  head += `<meta property="og:type" content="${escapeAttr(meta.type ?? "website")}">\n`;
  if (meta.description !== undefined) {
    const description = escapeAttr(meta.description);
    head +=
      `<meta name="description" content="${description}">\n` +
      `<meta property="og:description" content="${description}">\n`;
  }
  const declaredImage = meta.image === undefined ? undefined : absoluteUrl(meta.image, site);
  const image =
    declaredImage ??
    (meta.ogImage === undefined
      ? undefined
      : ogImageDataUri({
          description:
            meta.ogImage === true
              ? meta.description
              : (meta.ogImage.description ?? meta.description),
          site,
          title: meta.ogImage === true ? title : (meta.ogImage.title ?? title),
        }));
  if (image !== undefined) {
    head += `<meta property="og:image" content="${escapeAttr(image)}">\n`;
    if (meta.imageAlt !== undefined) {
      head += `<meta property="og:image:alt" content="${escapeAttr(meta.imageAlt)}">\n`;
    }
  }
  head += `<meta name="twitter:card" content="${image === undefined ? "summary" : "summary_large_image"}">\n`;
  head += `<meta name="twitter:title" content="${escapeAttr(title)}">\n`;
  if (meta.description !== undefined) {
    head += `<meta name="twitter:description" content="${escapeAttr(meta.description)}">\n`;
  }
  if (image !== undefined) {
    head += `<meta name="twitter:image" content="${escapeAttr(image)}">\n`;
  }
  const canonical = meta.canonical === undefined ? undefined : absoluteUrl(meta.canonical, site);
  if (canonical !== undefined) {
    head += `<link rel="canonical" href="${escapeAttr(canonical)}">\n`;
    head += `<meta property="og:url" content="${escapeAttr(canonical)}">\n`;
  }
  if (meta.robots !== undefined) {
    head += `<meta name="robots" content="${escapeAttr(meta.robots)}">\n`;
  }
  if (meta.structuredData !== undefined) {
    head += structuredDataScript(meta.structuredData);
  }
  return head;
}
