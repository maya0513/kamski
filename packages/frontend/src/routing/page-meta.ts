import type { PageMeta } from "./manifest.ts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const META_STRING_FIELDS = ["description", "image", "imageAlt", "type", "canonical", "robots"];

function assertStructuredData(
  value: unknown,
  context: string,
  suffix: string,
): NonNullable<PageMeta["structuredData"]> {
  const items: unknown[] = Array.isArray(value) ? value : [value];
  if (items.length === 0) {
    throw new Error(`${context} meta.structuredData must not be empty${suffix}`);
  }
  const checked: Record<string, unknown>[] = [];
  for (const item of items) {
    if (!isRecord(item) || typeof item["@type"] !== "string") {
      throw new TypeError(
        `${context} meta.structuredData must be an object or array of objects each carrying a "@type" string, as in { "@type": "Article", headline: "..." }${suffix}`,
      );
    }
    if (item["@type"] === "") {
      throw new Error(
        `${context} meta.structuredData must be an object or array of objects each carrying a "@type" string, as in { "@type": "Article", headline: "..." }${suffix}`,
      );
    }
    try {
      JSON.stringify(item);
    } catch {
      throw new Error(`${context} meta.structuredData must be JSON data without cycles${suffix}`);
    }
    checked.push(item);
  }
  if (Array.isArray(value)) {
    return checked;
  }
  return checked[0] as Record<string, unknown>;
}

function assertOgImage(
  ogImage: unknown,
  context: string,
  suffix: string,
): NonNullable<PageMeta["ogImage"]> {
  if (ogImage === true) {
    return true;
  } else if (isRecord(ogImage)) {
    const declared: { title?: string; description?: string } = {};
    for (const key of ["title", "description"] as const) {
      const field: unknown = ogImage[key];
      if (field !== undefined && typeof field !== "string") {
        throw new TypeError(`${context} meta.ogImage.${key} must be a string${suffix}`);
      }
      if (typeof field === "string") {
        declared[key] = field;
      }
    }
    for (const key of Object.keys(ogImage)) {
      if (key !== "title" && key !== "description") {
        throw new Error(
          `${context} meta.ogImage has an unknown field "${key}": known fields are title, description${suffix}`,
        );
      }
    }
    return declared;
  }
  throw new TypeError(
    `${context} meta.ogImage must be true or an object with title and description${suffix}`,
  );
}

export function assertPageMeta(value: unknown, context: string, suffix = ""): PageMeta {
  if (!isRecord(value)) {
    throw new TypeError(`${context} meta must be an object${suffix}`);
  }
  for (const key of Object.keys(value)) {
    if (key !== "structuredData" && key !== "ogImage" && !META_STRING_FIELDS.includes(key)) {
      throw new Error(
        `${context} meta has an unknown field "${key}": known fields are ${META_STRING_FIELDS.join(", ")}, structuredData, ogImage${suffix}`,
      );
    }
  }
  const meta: PageMeta = {};
  for (const key of META_STRING_FIELDS) {
    const field: unknown = value[key];
    if (field !== undefined && typeof field !== "string") {
      throw new TypeError(`${context} meta.${key} must be a string${suffix}`);
    }
    if (typeof field === "string") {
      if (key === "description") {
        meta.description = field;
      } else if (key === "image") {
        meta.image = field;
      } else if (key === "imageAlt") {
        meta.imageAlt = field;
      } else if (key === "type") {
        meta.type = field;
      } else if (key === "canonical") {
        meta.canonical = field;
      } else {
        meta.robots = field;
      }
    }
  }
  if (value.ogImage !== undefined) {
    meta.ogImage = assertOgImage(value.ogImage, context, suffix);
  }
  if (value.structuredData !== undefined) {
    meta.structuredData = assertStructuredData(value.structuredData, context, suffix);
  }
  return meta;
}

export type PageTitleDeclaration =
  | string
  | ((props: Record<string, unknown>) => string)
  | undefined;

export function resolveTitleValue(args: {
  title: PageTitleDeclaration;
  props: Record<string, unknown>;
  pattern: string;
  fallback: string;
}): string {
  const { fallback, pattern, props, title } = args;
  if (title === undefined) {
    return fallback;
  }
  const resolved: unknown = typeof title === "string" ? title : title(props);
  if (typeof resolved !== "string") {
    throw new TypeError(`page ${pattern} title function must return a string`);
  }
  return resolved;
}

export type PageMetaDeclarationValue =
  | PageMeta
  | ((props: Record<string, unknown>) => PageMeta | undefined)
  | undefined;

export function resolveMetaValue(args: {
  meta: PageMetaDeclarationValue;
  props: Record<string, unknown>;
  pattern: string;
  validateDeclaredObject: boolean;
}): PageMeta | undefined {
  const { meta, pattern, props, validateDeclaredObject } = args;
  if (meta === undefined) {
    return undefined;
  }
  if (typeof meta !== "function") {
    return validateDeclaredObject ? assertPageMeta(meta, `page ${pattern}:`) : meta;
  }
  const resolved: unknown = meta(props);
  if (resolved === undefined) {
    return undefined;
  }
  return assertPageMeta(resolved, `page ${pattern}:`);
}
