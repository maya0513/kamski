import type { PageMeta } from "../routing/manifest.ts";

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

export function syncHead(title: string, meta?: PageMeta): void {
  document.title = title;
  setMetaTag(DESCRIPTION_META, meta?.description);
  setMetaTag(OG_TITLE_META, meta === undefined ? undefined : title);
  setMetaTag(OG_DESCRIPTION_META, meta?.description);
  setMetaTag(
    OG_IMAGE_META,
    meta?.image !== undefined && /^(?:https?:\/\/|\/)/u.test(meta.image) ? meta.image : undefined,
  );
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
  if (typeof resolved !== "object" || resolved === null || Array.isArray(resolved)) {
    throw new TypeError(`page ${pattern}: meta must be an object`);
  }
  const out: PageMeta = {};
  for (const key of Object.keys(resolved)) {
    const field: unknown = Reflect.get(resolved, key);
    if (key !== "description" && key !== "image") {
      throw new TypeError(
        `page ${pattern}: unknown meta field "${key}": known meta fields are description, image`,
      );
    }
    if (field !== undefined && typeof field !== "string") {
      throw new TypeError(`page ${pattern}: meta.${key} must be a string`);
    }
    if (field !== undefined) {
      out[key] = field;
    }
  }
  return out;
}
