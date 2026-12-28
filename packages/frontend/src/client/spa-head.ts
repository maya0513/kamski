import { resolveMetaUrl } from "../render/meta-head.ts";
import { ogImagePath } from "../render/og-image.ts";
import type { PageMeta } from "../routing/page-meta.ts";

function setMeta(selector: string, create: () => HTMLElement, content: string | undefined): void {
  const existing = document.head.querySelector(selector);
  if (content === undefined) {
    existing?.remove();
    return;
  }
  const element = existing ?? create();
  if (existing === null) {
    document.head.append(element);
  }
  if (element.getAttribute("content") !== content) {
    element.setAttribute("content", content);
  }
}

function namedMeta(name: string): () => HTMLElement {
  return () => {
    const element = document.createElement("meta");
    element.setAttribute("name", name);
    return element;
  };
}

function propertyMeta(property: string): () => HTMLElement {
  return () => {
    const element = document.createElement("meta");
    element.setAttribute("property", property);
    return element;
  };
}

function headImage(meta: PageMeta | undefined, pathname: string | undefined): string | undefined {
  if (meta?.image !== undefined) {
    return resolveMetaUrl(meta.image);
  }
  if (meta?.ogImage !== undefined && pathname !== undefined) {
    return ogImagePath(pathname);
  }
  return undefined;
}

function syncMetaTags(args: {
  canonical: string | undefined;
  image: string | undefined;
  meta: PageMeta | undefined;
  title: string;
}): void {
  const { canonical, image, meta, title } = args;
  const present = meta !== undefined;
  setMeta('meta[name="description"]', namedMeta("description"), meta?.description);
  setMeta('meta[name="robots"]', namedMeta("robots"), meta?.robots);
  setMeta('meta[property="og:title"]', propertyMeta("og:title"), present ? title : undefined);
  setMeta(
    'meta[property="og:type"]',
    propertyMeta("og:type"),
    present ? (meta.type ?? "website") : undefined,
  );
  setMeta('meta[property="og:description"]', propertyMeta("og:description"), meta?.description);
  setMeta('meta[property="og:url"]', propertyMeta("og:url"), canonical);
  setMeta('meta[property="og:image"]', propertyMeta("og:image"), image);
  setMeta(
    'meta[property="og:image:alt"]',
    propertyMeta("og:image:alt"),
    image === undefined ? undefined : meta?.imageAlt,
  );
  const card = image === undefined ? "summary" : "summary_large_image";
  setMeta('meta[name="twitter:card"]', namedMeta("twitter:card"), present ? card : undefined);
  setMeta('meta[name="twitter:title"]', namedMeta("twitter:title"), present ? title : undefined);
  setMeta('meta[name="twitter:description"]', namedMeta("twitter:description"), meta?.description);
  setMeta('meta[name="twitter:image"]', namedMeta("twitter:image"), image);
}

function syncCanonical(canonical: string | undefined): void {
  const link = document.head.querySelector('link[rel="canonical"]');
  if (canonical === undefined) {
    link?.remove();
  } else if (link === null) {
    const created = document.createElement("link");
    created.setAttribute("rel", "canonical");
    created.setAttribute("href", canonical);
    document.head.append(created);
  } else if (link.getAttribute("href") !== canonical) {
    link.setAttribute("href", canonical);
  }
}

function syncStructuredData(meta: PageMeta | undefined): void {
  const script = document.head.querySelector('script[type="application/ld+json"]');
  if (meta?.structuredData === undefined) {
    script?.remove();
    return;
  }
  const entries = Array.isArray(meta.structuredData) ? meta.structuredData : [meta.structuredData],
    text = JSON.stringify(
      entries.map((entry) =>
        "@context" in entry
          ? entry
          : Object.fromEntries([["@context", "https://schema.org"], ...Object.entries(entry)]),
      ),
    );
  if (script === null) {
    const created = document.createElement("script");
    created.setAttribute("type", "application/ld+json");
    created.textContent = text;
    document.head.append(created);
  } else if (script.textContent !== text) {
    script.textContent = text;
  }
}

export function syncHead(title: string, meta?: PageMeta, pathname?: string): void {
  document.title = title;
  const canonical = meta?.canonical === undefined ? undefined : resolveMetaUrl(meta.canonical),
    image = headImage(meta, pathname);
  syncMetaTags({ canonical, image, meta, title });
  syncCanonical(canonical);
  syncStructuredData(meta);
}
