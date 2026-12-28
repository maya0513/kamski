import { isRecord } from "../config-helpers.ts";

export interface OgImageMeta {
  description?: string | undefined;
  title?: string | undefined;
}

export type StructuredData = Record<string, unknown> | Record<string, unknown>[];

export interface PageMeta {
  canonical?: string | undefined;
  description?: string | undefined;
  image?: string | undefined;
  imageAlt?: string | undefined;
  ogImage?: true | OgImageMeta | undefined;
  robots?: string | undefined;
  structuredData?: StructuredData | undefined;
  type?: string | undefined;
}

const META_FIELDS = [
  "description",
  "image",
  "imageAlt",
  "type",
  "canonical",
  "robots",
  "structuredData",
  "ogImage",
];
const STRING_FIELDS = ["description", "image", "imageAlt", "type", "canonical", "robots"];

function assertJsonData(value: unknown, seen: Set<object>, where: string): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new TypeError(`${where} meta.structuredData must be JSON data without cycles`);
    }
    return;
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      throw new Error(`${where} meta.structuredData must be JSON data without cycles`);
    }
    seen.add(value);
    for (const item of value) {
      assertJsonData(item, seen, where);
    }
    seen.delete(value);
    return;
  }
  if (isRecord(value)) {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new Error(`${where} meta.structuredData must be JSON data without cycles`);
    }
    if (seen.has(value)) {
      throw new Error(`${where} meta.structuredData must be JSON data without cycles`);
    }
    seen.add(value);
    for (const item of Object.values(value)) {
      assertJsonData(item, seen, where);
    }
    seen.delete(value);
    return;
  }
  throw new Error(`${where} meta.structuredData must be JSON data without cycles`);
}

function assertStructuredData(value: unknown, where: string): void {
  const message = `${where} meta.structuredData must be an object or array of objects each carrying a "@type" string, as in { "@type": "Article", headline: "..." }`;
  const entries = Array.isArray(value) ? value : [value];
  if (Array.isArray(value) && value.length === 0) {
    throw new Error(`${where} meta.structuredData must not be empty`);
  }
  for (const entry of entries) {
    if (!isRecord(entry) || typeof entry["@type"] !== "string") {
      throw new TypeError(message);
    }
    if (entry["@type"] === "") {
      throw new Error(message);
    }
  }
  assertJsonData(value, new Set(), where);
}

function assertOgImage(value: unknown, where: string): void {
  if (value === true) {
    return;
  }
  if (!isRecord(value)) {
    throw new TypeError(`${where} meta.ogImage must be true or an object`);
  }
  for (const key of Object.keys(value)) {
    if (key !== "title" && key !== "description") {
      throw new Error(
        `${where} meta.ogImage has an unknown field "${key}": known fields are title, description`,
      );
    }
    if (typeof value[key] !== "string") {
      throw new TypeError(`${where} meta.ogImage.${key} must be a string`);
    }
  }
}

export function assertPageMeta(value: unknown, where: string): PageMeta {
  if (!isRecord(value)) {
    throw new TypeError(`${where} meta must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!META_FIELDS.includes(key)) {
      throw new Error(
        `${where} meta has an unknown field "${key}": known fields are ${META_FIELDS.join(", ")}`,
      );
    }
  }
  for (const field of STRING_FIELDS) {
    if (value[field] !== undefined && typeof value[field] !== "string") {
      throw new TypeError(`${where} meta.${field} must be a string`);
    }
  }
  if (value.structuredData !== undefined) {
    assertStructuredData(value.structuredData, where);
  }
  if (value.ogImage !== undefined) {
    assertOgImage(value.ogImage, where);
  }
  return value;
}
