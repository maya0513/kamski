import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { scanFiles } from "./build-helpers.ts";
import { copyFileWithDirs, writeFileWithDirs } from "@kamski-js/core/node";
import type {
  DecodedImage,
  ImageFormat,
  ImageManifest,
  ImageManifestEntry,
  ImageTransformer,
  KamskiConfig,
} from "@kamski-js/frontend/internal/build";
import { defaultImageTransformer, imageFormatFromPath } from "@kamski-js/frontend/images";

const DEFAULT_IMAGE_WIDTHS: readonly number[] = [320, 640, 960, 1280];

const DEFAULT_IMAGE_QUALITY = 80;

const IMAGE_CACHE_VERSION = "1";

export interface GeneratedImages {
  manifest: ImageManifest;
  files: string[];
}

function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTransformer(value: unknown): value is ImageTransformer {
  if (
    !isObjectLike(value) ||
    !("decode" in value) ||
    !("resize" in value) ||
    !("encode" in value)
  ) {
    return false;
  }
  return (
    typeof value.decode === "function" &&
    typeof value.resize === "function" &&
    typeof value.encode === "function"
  );
}

export async function resolveImageTransformer(
  root: string,
  config: KamskiConfig,
): Promise<ImageTransformer> {
  const specifier = config.images?.transformer;
  if (specifier === undefined) {
    return defaultImageTransformer;
  }
  const imported = (await import(pathToFileURL(join(root, specifier)).href)) as {
    default?: unknown;
    transformer?: unknown;
  };
  const candidate = imported.transformer ?? imported.default;
  if (!isTransformer(candidate)) {
    throw new Error(
      `images.transformer module ${specifier} must export a transformer (a "transformer" named export or a default export) with decode/resize/encode functions`,
    );
  }
  return candidate;
}

function normalizedWidths(config: KamskiConfig): number[] {
  const widths = config.images?.widths ?? DEFAULT_IMAGE_WIDTHS;
  return [...new Set(widths)].toSorted((a, b) => a - b);
}

function variantFileName(sourceFile: string, width: number, format: ImageFormat): string {
  const base = sourceFile.replace(/\.[^.]+$/u, "");
  const ext = format === "jpeg" ? "jpg" : format;
  return `${base}-${width}w.${ext}`;
}

async function generateVariants(args: {
  file: string;
  format: ImageFormat;
  decoded: DecodedImage;
  transformer: ImageTransformer;
  widths: number[];
  quality: number;
  stagingDir: string;
}): Promise<{ entry: ImageManifestEntry; files: string[] }> {
  const { decoded, file, format, quality, stagingDir, transformer } = args;
  const targets = [...args.widths.filter((width) => width < decoded.width), decoded.width];
  const formats: ImageFormat[] = format === "webp" ? ["webp"] : ["webp", format];
  const targetImages = await Promise.all(
    targets.map(async (width) => ({
      image: width === decoded.width ? decoded : await transformer.resize(decoded, width),
      width,
    })),
  );
  const pairs = targetImages.flatMap(({ image, width }) =>
    formats.map((targetFormat) => ({ image, targetFormat, width })),
  );
  const results = await Promise.all(
    pairs.map(async ({ image, targetFormat, width }) => {
      if (width === decoded.width && targetFormat === format) {
        return {
          file: null,
          variant: { format, src: `/images/${file}`, width },
        };
      }
      const name = variantFileName(file, width, targetFormat);
      const encoded = await transformer.encode(image, targetFormat, quality);
      await writeFileWithDirs(join(stagingDir, "images", name), encoded);
      return {
        file: `images/${name}`,
        variant: { format: targetFormat, src: `/images/${name}`, width },
      };
    }),
  );
  return {
    entry: {
      height: decoded.height,
      variants: results.map((result) => result.variant),
      width: decoded.width,
    },
    files: results.flatMap((result) => (result.file === null ? [] : [result.file])),
  };
}

function imageCacheKey(args: {
  source: Uint8Array;
  format: ImageFormat;
  widths: number[];
  quality: number;
}): string {
  const sourceHash = createHash("sha256").update(args.source).digest("hex");
  return createHash("sha256")
    .update(
      `${sourceHash}|${args.format}|${args.widths.join(",")}|${args.quality}|v${IMAGE_CACHE_VERSION}`,
    )
    .digest("hex");
}

function imageCacheDir(root: string, transformer: ImageTransformer): string | null {
  if (transformer !== defaultImageTransformer) {
    return null;
  }
  return existsSync(join(root, "node_modules"))
    ? join(root, "node_modules", ".cache", "kamski", "images")
    : null;
}

interface ImageCacheMeta {
  entry: ImageManifestEntry;
  files: string[];
}

async function readImageCache(dir: string, key: string): Promise<ImageCacheMeta | null> {
  try {
    const meta: unknown = JSON.parse(await readFile(join(dir, key, "meta.json"), "utf8"));
    if (!isObjectLike(meta) || !isObjectLike(meta.entry)) {
      return null;
    }
    const { entry } = meta;
    if (
      typeof entry.width !== "number" ||
      typeof entry.height !== "number" ||
      !Array.isArray(entry.variants) ||
      !Array.isArray(meta.files) ||
      !meta.files.every(
        (file) =>
          typeof file === "string" &&
          file.startsWith("images/") &&
          !file.includes("..") &&
          !file.includes("\\") &&
          !file.startsWith("/"),
      ) ||
      !entry.variants.every(
        (variant) =>
          isObjectLike(variant) &&
          typeof variant.src === "string" &&
          variant.src.startsWith("/images/") &&
          !variant.src.includes("..") &&
          typeof variant.width === "number",
      )
    ) {
      return null;
    }
    return {
      entry: {
        height: entry.height,
        variants: entry.variants as ImageManifestEntry["variants"],
        width: entry.width,
      },
      files: meta.files as string[],
    };
  } catch {
    return null;
  }
}

async function copyRelativeFiles(
  fromDir: string,
  toDir: string,
  files: readonly string[],
): Promise<void> {
  await Promise.all(
    files.map(async (rel) => {
      await copyFileWithDirs(join(fromDir, rel), join(toDir, rel));
    }),
  );
}

async function copyImageCache(args: {
  dir: string;
  key: string;
  files: string[];
  stagingDir: string;
}): Promise<boolean> {
  try {
    await copyRelativeFiles(join(args.dir, args.key), args.stagingDir, args.files);
    return true;
  } catch {
    return false;
  }
}

async function writeImageCache(args: {
  dir: string;
  key: string;
  stagingDir: string;
  generated: { entry: ImageManifestEntry; files: string[] };
}): Promise<void> {
  const entryDir = join(args.dir, args.key);
  await copyRelativeFiles(args.stagingDir, entryDir, args.generated.files)
    .then(async () => {
      await writeFile(
        join(entryDir, "meta.json"),
        `${JSON.stringify({ entry: args.generated.entry, files: args.generated.files })}\n`,
      );
    })
    .catch(() => null);
}

interface SourceImageArgs {
  cacheDir: string | null;
  file: string;
  format: ImageFormat;
  imagesAbs: string;
  quality: number;
  stagingDir: string;
  transformer: ImageTransformer;
  widths: number[];
}

async function generateAndCache(args: {
  cache: { dir: string; key: string } | null;
  file: string;
  format: ImageFormat;
  quality: number;
  source: Uint8Array;
  stagingDir: string;
  transformer: ImageTransformer;
  widths: number[];
}): Promise<{ entry: ImageManifestEntry; files: string[] }> {
  const decoded = await args.transformer.decode(args.source, args.format);
  const generated = await generateVariants({
    decoded,
    file: args.file,
    format: args.format,
    quality: args.quality,
    stagingDir: args.stagingDir,
    transformer: args.transformer,
    widths: args.widths,
  });
  if (args.cache !== null) {
    await writeImageCache({
      dir: args.cache.dir,
      generated,
      key: args.cache.key,
      stagingDir: args.stagingDir,
    });
  }
  return generated;
}

async function generateSourceImage(
  args: SourceImageArgs,
): Promise<{ entry: ImageManifestEntry; file: string; files: string[] }> {
  const { cacheDir, file, format, imagesAbs, quality, stagingDir, transformer, widths } = args;
  const source = await readFile(join(imagesAbs, file));
  const cache =
    cacheDir === null
      ? null
      : { dir: cacheDir, key: imageCacheKey({ format, quality, source, widths }) };
  const hit = cache === null ? null : await readImageCache(cache.dir, cache.key);
  const generated =
    cache !== null &&
    hit !== null &&
    (await copyImageCache({ dir: cache.dir, files: hit.files, key: cache.key, stagingDir }))
      ? hit
      : await generateAndCache({
          cache,
          file,
          format,
          quality,
          source,
          stagingDir,
          transformer,
          widths,
        });
  await copyFileWithDirs(join(imagesAbs, file), join(stagingDir, "images", file));
  return { entry: generated.entry, file, files: [...generated.files, `images/${file}`] };
}

function imageManifestSource(from: string, manifest: ImageManifest): string {
  return [
    "// kamski build が生成する画像マニフェスト。手で編集しない。",
    `import type { ImageManifest } from ${JSON.stringify(from)};`,
    `export const imageManifest: ImageManifest = ${JSON.stringify(manifest)};`,
    "",
  ].join("\n");
}

export async function generateImages(args: {
  root: string;
  config: KamskiConfig;
  stagingDir: string;
  manifestFile: string;
  frameworkInternal: string;
}): Promise<GeneratedImages> {
  const { config, root, stagingDir } = args;
  const imagesAbs = join(root, config.imagesDir);
  const scanned = await scanFiles(imagesAbs);
  const sources = scanned.flatMap((file) => {
    const format = imageFormatFromPath(file);
    return format === null ? [] : [{ file, format }];
  });
  const manifest: Record<string, ImageManifestEntry> = {};
  const written: string[] = [];
  if (sources.length > 0) {
    const transformer = await resolveImageTransformer(root, config);
    const widths = normalizedWidths(config);
    const quality = config.images?.quality ?? DEFAULT_IMAGE_QUALITY;
    const cacheDir = imageCacheDir(root, transformer);
    const generated = await Promise.all(
      sources.map(async ({ file, format }) => {
        const item = await generateSourceImage({
          cacheDir,
          file,
          format,
          imagesAbs,
          quality,
          stagingDir,
          transformer,
          widths,
        });
        return item;
      }),
    );
    for (const item of generated) {
      manifest[item.file] = item.entry;
      written.push(...item.files);
    }
  }
  const browserManifestFile = join(dirname(dirname(args.manifestFile)), "images.ts");
  await Promise.all([
    writeFileWithDirs(args.manifestFile, imageManifestSource(args.frameworkInternal, manifest)),
    writeFileWithDirs(browserManifestFile, imageManifestSource("@kamski-js/frontend", manifest)),
  ]);
  return { files: written.toSorted(), manifest };
}
