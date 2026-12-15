import type { PageMeta } from "../routing/manifest.ts";
import { assertPageMeta } from "../routing/page-meta.ts";
import { ogImagePath } from "../render/og-image.ts";

export interface PageHeadModule {
  page?: {
    title?: string | ((props: Record<string, unknown>) => string);
    meta?: PageMeta | ((props: Record<string, unknown>) => PageMeta | undefined);
  };
}

interface MetaTagSpec {
  attrName: string;
  attrValue: string;
  selector: string;
}

const DESCRIPTION_META: MetaTagSpec = {
    attrName: "name",
    attrValue: "description",
    selector: 'meta[name="description"]',
  },
  OG_TITLE_META: MetaTagSpec = {
    attrName: "property",
    attrValue: "og:title",
    selector: 'meta[property="og:title"]',
  },
  OG_DESCRIPTION_META: MetaTagSpec = {
    attrName: "property",
    attrValue: "og:description",
    selector: 'meta[property="og:description"]',
  },
  OG_IMAGE_META: MetaTagSpec = {
    attrName: "property",
    attrValue: "og:image",
    selector: 'meta[property="og:image"]',
  },
  OG_TYPE_META: MetaTagSpec = {
    attrName: "property",
    attrValue: "og:type",
    selector: 'meta[property="og:type"]',
  },
  OG_IMAGE_ALT_META: MetaTagSpec = {
    attrName: "property",
    attrValue: "og:image:alt",
    selector: 'meta[property="og:image:alt"]',
  },
  OG_URL_META: MetaTagSpec = {
    attrName: "property",
    attrValue: "og:url",
    selector: 'meta[property="og:url"]',
  },
  ROBOTS_META: MetaTagSpec = {
    attrName: "name",
    attrValue: "robots",
    selector: 'meta[name="robots"]',
  },
  TWITTER_CARD_META: MetaTagSpec = {
    attrName: "name",
    attrValue: "twitter:card",
    selector: 'meta[name="twitter:card"]',
  },
  TWITTER_TITLE_META: MetaTagSpec = {
    attrName: "name",
    attrValue: "twitter:title",
    selector: 'meta[name="twitter:title"]',
  },
  TWITTER_DESCRIPTION_META: MetaTagSpec = {
    attrName: "name",
    attrValue: "twitter:description",
    selector: 'meta[name="twitter:description"]',
  },
  TWITTER_IMAGE_META: MetaTagSpec = {
    attrName: "name",
    attrValue: "twitter:image",
    selector: 'meta[name="twitter:image"]',
  };

function setMetaTag(spec: MetaTagSpec, content: string | undefined): void {
  const existing = document.head.querySelector<HTMLMetaElement>(spec.selector);
  if (content === undefined) {
    existing?.remove();
    return;
  }
  if (existing === null) {
    const tag = document.createElement("meta");
    tag.setAttribute(spec.attrName, spec.attrValue);
    tag.setAttribute("content", content);
    document.head.append(tag);
  } else if (existing.getAttribute("content") !== content) {
    existing.setAttribute("content", content);
  }
}

function syncCanonical(canonical: string | undefined): void {
  const existing = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (canonical === undefined) {
    existing?.remove();
    return;
  }
  if (existing === null) {
    const link = document.createElement("link");
    link.setAttribute("rel", "canonical");
    link.setAttribute("href", canonical);
    document.head.append(link);
  } else if (existing.getAttribute("href") !== canonical) {
    existing.setAttribute("href", canonical);
  }
}

function syncStructuredData(data: PageMeta["structuredData"]): void {
  for (const script of document.head.querySelectorAll('script[type="application/ld+json"]')) {
    script.remove();
  }
  if (data === undefined) {
    return;
  }
  const items = Array.isArray(data) ? data : [data];
  for (const item of items) {
    const script = document.createElement("script");
    script.setAttribute("type", "application/ld+json");
    script.textContent = JSON.stringify(
      item["@context"] === undefined ? { "@context": "https://schema.org", ...item } : item,
    );
    document.head.append(script);
  }
}

function declaredUrl(value: string | undefined): string | undefined {
  return value !== undefined && /^(?:https?:\/\/|\/)/u.test(value) ? value : undefined;
}

export function syncHead(title: string, meta?: PageMeta, pathname?: string): void {
  document.title = title;
  const image =
    declaredUrl(meta?.image) ??
    (meta?.ogImage === undefined || pathname === undefined ? undefined : ogImagePath(pathname));
  const canonical = declaredUrl(meta?.canonical);
  setMetaTag(DESCRIPTION_META, meta?.description);
  setMetaTag(OG_TITLE_META, meta === undefined ? undefined : title);
  setMetaTag(OG_TYPE_META, meta === undefined ? undefined : (meta.type ?? "website"));
  setMetaTag(OG_DESCRIPTION_META, meta?.description);
  setMetaTag(OG_IMAGE_META, image);
  setMetaTag(OG_IMAGE_ALT_META, image === undefined ? undefined : meta?.imageAlt);
  setMetaTag(OG_URL_META, canonical);
  setMetaTag(ROBOTS_META, meta?.robots);
  const card = image === undefined ? "summary" : "summary_large_image";
  setMetaTag(TWITTER_CARD_META, meta === undefined ? undefined : card);
  setMetaTag(TWITTER_TITLE_META, meta === undefined ? undefined : title);
  setMetaTag(TWITTER_DESCRIPTION_META, meta?.description);
  setMetaTag(TWITTER_IMAGE_META, image);
  syncCanonical(canonical);
  syncStructuredData(meta?.structuredData);
}

export function resolveTitle(
  mod: PageHeadModule,
  props: Record<string, unknown>,
  fallback: string,
): string {
  const pattern = String(props.pathname);
  const { title } = mod.page ?? {};
  if (title === undefined) {
    return fallback;
  }
  const resolved: unknown = typeof title === "string" ? title : title(props);
  if (typeof resolved !== "string") {
    throw new TypeError(`page ${pattern} title function must return a string`);
  }
  return resolved;
}

export function resolveMeta(
  mod: PageHeadModule,
  props: Record<string, unknown>,
  pattern: string,
): PageMeta | undefined {
  const { meta } = mod.page ?? {};
  const resolved: unknown = typeof meta === "function" ? meta(props) : meta;
  if (resolved === undefined) {
    return undefined;
  }
  return assertPageMeta(resolved, `page ${pattern}:`);
}
