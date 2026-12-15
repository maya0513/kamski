import type { KamskiConfig } from "./config.ts";
import {
  assertConfigKnownKeys,
  assertConfigRecord,
  normalizeRelativePath,
} from "./config-helpers.ts";

const IMAGE_KEYS = new Set(["widths", "quality", "transformer", "formats", "remote"]);

function validateImageFormats(formats: unknown): ("avif" | "webp")[] | undefined {
  if (formats === undefined) {
    return undefined;
  }
  if (!Array.isArray(formats)) {
    throw new TypeError('kamski config: images.formats must be an array such as ["avif", "webp"]');
  }
  const seen = new Set<unknown>(),
    validated: ("avif" | "webp")[] = [];
  for (const format of formats) {
    if (typeof format !== "string") {
      throw new TypeError(
        `kamski config: images.formats entries must be "avif" or "webp": ${String(format)}`,
      );
    }
    if (format !== "avif" && format !== "webp") {
      throw new Error(`kamski config: images.formats entries must be "avif" or "webp": ${format}`);
    }
    if (seen.has(format)) {
      throw new Error(`kamski config: images.formats must not repeat a format: ${format}`);
    }
    seen.add(format);
    validated.push(format);
  }
  return validated;
}

function validateRemoteImages(remote: unknown): Record<string, string> | undefined {
  if (remote === undefined) {
    return undefined;
  }
  assertConfigRecord("images.remote", remote);
  const validated: Record<string, string> = {};
  for (const [name, url] of Object.entries(remote)) {
    if (
      name.startsWith("/") ||
      name.split("/").includes("..") ||
      !/\.(?:png|jpe?g|webp|avif)$/iu.test(name)
    ) {
      throw new Error(
        `kamski config: images.remote keys must be relative image paths such as "hero.jpg": ${name}`,
      );
    }
    if (typeof url !== "string") {
      throw new TypeError(`kamski config: images.remote["${name}"] must be a URL string`);
    }
    const parsed = URL.parse(url);
    if (parsed === null) {
      throw new Error(
        `kamski config: images.remote["${name}"] must be an absolute URL such as "https://cdn.example/hero.jpg"`,
      );
    }
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) {
      throw new Error(
        `kamski config: images.remote["${name}"] must use https (http is accepted for loopback hosts)`,
      );
    }
    if (parsed.username !== "" || parsed.password !== "" || parsed.hash !== "") {
      throw new Error(
        `kamski config: images.remote["${name}"] must not contain credentials or a fragment`,
      );
    }
    validated[name] = url;
  }
  return validated;
}

function validateWidths(widths: unknown): number[] | undefined {
  if (widths === undefined) {
    return undefined;
  }
  if (!Array.isArray(widths)) {
    throw new TypeError("kamski config: images.widths must be an array");
  }
  if (widths.length > 16) {
    throw new Error("kamski config: images.widths must contain at most 16 entries");
  }
  const validated: number[] = [];
  for (const width of widths) {
    if (typeof width !== "number") {
      throw new TypeError(
        `kamski config: images.widths must be positive integers: ${String(width)}`,
      );
    }
    if (!Number.isInteger(width) || width <= 0 || width > 8192) {
      throw new Error(`kamski config: images.widths must be positive integers: ${String(width)}`);
    }
    validated.push(width);
  }
  return validated;
}

function validateQuality(quality: unknown): number | undefined {
  if (quality === undefined) {
    return undefined;
  }
  if (typeof quality !== "number") {
    const shown: unknown = quality;
    throw new TypeError(
      `kamski config: images.quality must be an integer from 1 to 100: ${String(shown)}`,
    );
  }
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
    const shown: unknown = quality;
    throw new Error(
      `kamski config: images.quality must be an integer from 1 to 100: ${String(shown)}`,
    );
  }
  return quality;
}

export function validateImages(value: unknown): NonNullable<KamskiConfig["images"]> {
  assertConfigRecord("images", value);
  assertConfigKnownKeys("images.", value, IMAGE_KEYS);
  const formats = validateImageFormats(value.formats),
    quality = validateQuality(value.quality),
    remote = validateRemoteImages(value.remote),
    widths = validateWidths(value.widths),
    transformer =
      value.transformer === undefined
        ? undefined
        : normalizeRelativePath("images.transformer", value.transformer);
  return {
    ...(formats === undefined ? {} : { formats }),
    ...(quality === undefined ? {} : { quality }),
    ...(remote === undefined ? {} : { remote }),
    ...(transformer === undefined ? {} : { transformer }),
    ...(widths === undefined ? {} : { widths }),
  };
}
