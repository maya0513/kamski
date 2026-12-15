import type { KamskiConfig } from "./config.ts";
import {
  assertConfigKnownKeys,
  assertConfigRecord,
  normalizeRelativePath,
} from "./config-helpers.ts";

const OG_IMAGE_KEYS = new Set(["fonts"]);
const FONT_EXTENSIONS = [".ttf", ".otf", ".ttc", ".woff2"];

export function validateOgImage(value: unknown): NonNullable<KamskiConfig["ogImage"]> {
  assertConfigRecord("ogImage", value);
  assertConfigKnownKeys("ogImage.", value, OG_IMAGE_KEYS);
  const { fonts } = value as { fonts?: unknown };
  if (!Array.isArray(fonts)) {
    throw new TypeError(
      'kamski config: ogImage.fonts must be a non-empty array of font file paths such as ["./fonts/NotoSansJP-Regular.ttf", "./fonts/NotoSansJP-Bold.ttf"]',
    );
  }
  if (fonts.length === 0) {
    throw new Error(
      'kamski config: ogImage.fonts must be a non-empty array of font file paths such as ["./fonts/NotoSansJP-Regular.ttf", "./fonts/NotoSansJP-Bold.ttf"]',
    );
  }
  const seen = new Set<string>();
  const normalized = fonts.map((font) => {
    const path = normalizeRelativePath("ogImage.fonts entry", font);
    if (!FONT_EXTENSIONS.some((extension) => path.toLowerCase().endsWith(extension))) {
      throw new Error(
        `kamski config: ogImage.fonts entries must name .ttf, .otf, .ttc, or .woff2 font files: ${path}`,
      );
    }
    if (seen.has(path)) {
      throw new Error(`kamski config: ogImage.fonts contains a duplicate: ${path}`);
    }
    seen.add(path);
    return path;
  });
  return { fonts: normalized };
}
