import { escapeAttr } from "../escape.ts";
import type { PageMeta } from "../routing/page-meta.ts";
import { ogImagePath } from "./og-image.ts";

export function resolveMetaUrl(value: string | undefined, site?: string): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (/^https?:\/\//u.test(value)) {
    return value;
  }
  if (!value.startsWith("/") || value.startsWith("//")) {
    return undefined;
  }
  if (site === undefined) {
    return value;
  }
  return `${site.replace(/\/+$/u, "")}${value}`;
}

function structuredDataScript(entry: Record<string, unknown>): string {
  const withContext = Object.hasOwn(entry, "@context")
    ? entry
    : { "@context": "https://schema.org", ...entry };
  const json = JSON.stringify(withContext).replaceAll("<", String.raw`\u003c`);
  return `<script type="application/ld+json">${json}</script>`;
}

export function metaHead(args: {
  meta: PageMeta | undefined;
  pathname?: string | undefined;
  site: string | undefined;
  title: string;
}): string {
  const { meta, title } = args;
  if (meta === undefined) {
    return "";
  }
  const lines: string[] = [
    `<meta property="og:title" content="${escapeAttr(title)}">`,
    `<meta property="og:type" content="${escapeAttr(meta.type ?? "website")}">`,
  ];
  if (meta.description !== undefined) {
    lines.push(
      `<meta name="description" content="${escapeAttr(meta.description)}">`,
      `<meta property="og:description" content="${escapeAttr(meta.description)}">`,
    );
  }
  const canonical = resolveMetaUrl(meta.canonical, args.site);
  if (canonical !== undefined) {
    lines.push(
      `<link rel="canonical" href="${escapeAttr(canonical)}">`,
      `<meta property="og:url" content="${escapeAttr(canonical)}">`,
    );
  }
  let image = resolveMetaUrl(meta.image, args.site);
  if (image === undefined && meta.ogImage !== undefined) {
    if (args.pathname === undefined) {
      throw new Error("meta.ogImage requires the page pathname to name the generated image");
    }
    image = resolveMetaUrl(ogImagePath(args.pathname), args.site);
  }
  if (image !== undefined) {
    lines.push(`<meta property="og:image" content="${escapeAttr(image)}">`);
    if (meta.imageAlt !== undefined) {
      lines.push(`<meta property="og:image:alt" content="${escapeAttr(meta.imageAlt)}">`);
    }
  }
  if (meta.robots !== undefined) {
    lines.push(`<meta name="robots" content="${escapeAttr(meta.robots)}">`);
  }
  lines.push(
    `<meta name="twitter:card" content="${image === undefined ? "summary" : "summary_large_image"}">`,
    `<meta name="twitter:title" content="${escapeAttr(title)}">`,
  );
  if (meta.description !== undefined) {
    lines.push(`<meta name="twitter:description" content="${escapeAttr(meta.description)}">`);
  }
  if (image !== undefined) {
    lines.push(`<meta name="twitter:image" content="${escapeAttr(image)}">`);
  }
  if (meta.structuredData !== undefined) {
    const entries = Array.isArray(meta.structuredData)
      ? meta.structuredData
      : [meta.structuredData];
    for (const entry of entries) {
      lines.push(structuredDataScript(entry));
    }
  }
  return lines.map((line) => `${line}\n`).join("");
}
