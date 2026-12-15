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
    throw new TypeError(`${context} meta.structuredData must not be empty${suffix}`);
  }
  const checked: Record<string, unknown>[] = [];
  for (const item of items) {
    if (!isRecord(item) || typeof item["@type"] !== "string" || item["@type"] === "") {
      throw new TypeError(
        `${context} meta.structuredData must be an object or array of objects each carrying a "@type" string, as in { "@type": "Article", headline: "..." }${suffix}`,
      );
    }
    try {
      JSON.stringify(item);
    } catch {
      throw new TypeError(
        `${context} meta.structuredData must be JSON data without cycles${suffix}`,
      );
    }
    checked.push(item);
  }
  return Array.isArray(value) ? checked : (checked[0] ?? {});
}

export function assertPageMeta(value: unknown, context: string, suffix = ""): PageMeta {
  if (!isRecord(value)) {
    throw new TypeError(`${context} meta must be an object${suffix}`);
  }
  for (const key of Object.keys(value)) {
    if (key !== "structuredData" && !META_STRING_FIELDS.includes(key)) {
      throw new TypeError(
        `${context} unknown meta field "${key}": known meta fields are ${META_STRING_FIELDS.join(", ")}, structuredData${suffix}`,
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
  if (value.structuredData !== undefined) {
    meta.structuredData = assertStructuredData(value.structuredData, context, suffix);
  }
  return meta;
}
