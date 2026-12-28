import { assertKnownKeys, isRecord, normalizeRelativePath } from "./config-helpers.ts";

export interface OgImageConfig {
  fonts: string[];
}

const FONT_EXTENSION = /\.(?:ttf|otf|ttc|woff2)$/iu;

export function validateOgImageConfig(value: unknown): OgImageConfig {
  if (!isRecord(value)) {
    throw new TypeError("ogImage must be an object");
  }
  assertKnownKeys(value, ["fonts"], "ogImage");
  if (!Array.isArray(value.fonts) || value.fonts.length === 0) {
    throw new Error("ogImage.fonts must be a non-empty array");
  }
  const fonts: string[] = [];
  for (const font of value.fonts) {
    const normalized = normalizeRelativePath("ogImage.fonts", font, true);
    if (!FONT_EXTENSION.test(normalized)) {
      throw new Error(
        `ogImage.fonts entries must name .ttf, .otf, .ttc, or .woff2 font files: ${normalized}`,
      );
    }
    if (fonts.includes(normalized)) {
      throw new Error(`ogImage.fonts contains a duplicate: ${normalized}`);
    }
    fonts.push(normalized);
  }
  return { fonts };
}
