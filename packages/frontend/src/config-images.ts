import { assertKnownKeys, isRecord, normalizeRelativePath } from "./config-helpers.ts";

export interface ImagesConfig {
  formats?: ("avif" | "webp")[] | undefined;
  quality?: number | undefined;
  remote?: Record<string, string> | undefined;
  transformer?: string | undefined;
  widths?: number[] | undefined;
}

const KNOWN_KEYS = ["widths", "quality", "transformer", "formats", "remote"];

function describeValue(value: unknown): string {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
    ? String(value)
    : typeof value;
}

function validateWidths(value: unknown): number[] {
  if (!Array.isArray(value)) {
    throw new TypeError("images.widths must be an array");
  }
  if (value.length > 16) {
    throw new Error(`images.widths must declare at most 16 widths: ${value.length}`);
  }
  const widths: number[] = [];
  for (const width of value) {
    if (typeof width !== "number") {
      throw new TypeError(`images.widths must be positive integers: ${describeValue(width)}`);
    }
    if (!Number.isInteger(width) || width < 1) {
      throw new Error(`images.widths must be positive integers: ${describeValue(width)}`);
    }
    widths.push(width);
  }
  return widths;
}

function validateFormats(value: unknown): ("avif" | "webp")[] {
  if (!Array.isArray(value)) {
    throw new TypeError("images.formats must be an array");
  }
  const formats: ("avif" | "webp")[] = [];
  for (const format of value) {
    if (typeof format !== "string") {
      throw new TypeError(`images.formats entries must be "avif" or "webp": ${String(format)}`);
    }
    if (format !== "avif" && format !== "webp") {
      throw new Error(`images.formats entries must be "avif" or "webp": ${format}`);
    }
    if (formats.includes(format)) {
      throw new Error(`images.formats must not repeat a format: ${format}`);
    }
    formats.push(format);
  }
  return formats;
}

function parseRemoteUrl(key: string, url: string): URL {
  try {
    return new URL(url);
  } catch {
    throw new Error(`images.remote["${key}"] must be an absolute URL: ${url}`);
  }
}

function validateRemote(value: unknown): Record<string, string> {
  if (!isRecord(value)) {
    throw new TypeError("images.remote must be an object");
  }
  const remote: Record<string, string> = {};
  for (const [key, url] of Object.entries(value)) {
    if (key.startsWith("/") || key.includes("\\") || key.split("/").includes("..") || key === "") {
      throw new Error(`images.remote keys must be relative image paths: ${key}`);
    }
    if (typeof url !== "string") {
      throw new TypeError(`images.remote["${key}"] must be a URL string`);
    }
    const parsed = parseRemoteUrl(key, url);
    if (parsed.protocol !== "https:") {
      throw new Error(`images.remote["${key}"] must use https: ${url}`);
    }
    if (parsed.username !== "" || parsed.password !== "" || parsed.hash !== "") {
      throw new Error(`images.remote["${key}"] must not contain credentials or a fragment`);
    }
    remote[key] = url;
  }
  return remote;
}

export function validateImagesConfig(value: unknown): ImagesConfig {
  if (!isRecord(value)) {
    throw new TypeError("images must be an object");
  }
  assertKnownKeys(value, KNOWN_KEYS, "images");
  const images: ImagesConfig = {};
  if (value.widths !== undefined) {
    images.widths = validateWidths(value.widths);
  }
  if (value.quality !== undefined) {
    if (typeof value.quality !== "number") {
      throw new TypeError(
        `images.quality must be an integer from 1 to 100: ${describeValue(value.quality)}`,
      );
    }
    if (!Number.isInteger(value.quality) || value.quality < 1 || value.quality > 100) {
      throw new Error(
        `images.quality must be an integer from 1 to 100: ${describeValue(value.quality)}`,
      );
    }
    images.quality = value.quality;
  }
  if (value.transformer !== undefined) {
    images.transformer = normalizeRelativePath("images.transformer", value.transformer);
  }
  if (value.formats !== undefined) {
    images.formats = validateFormats(value.formats);
  }
  if (value.remote !== undefined) {
    images.remote = validateRemote(value.remote);
  }
  return images;
}
