import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { scanFiles } from "./build-helpers.ts";
import { copyFileWithDirs, writeFileWithDirs } from "@kamski-js/core/node";
import {
  type ImageFormat,
  type ImageTransformer,
  defaultImageTransformer,
  imageFormatFromPath,
} from "@kamski-js/images";
import type {
  ImageManifest,
  ImageManifestEntry,
  KamskiConfig,
} from "@kamski-js/frontend/internal/build";

import { imageWorkerCount, imageWorkerUrl, runWorkerPool } from "./image-pool.ts";
import {
  generateVariants,
  type GeneratedVariants,
  type ImageWorkerTask,
} from "./image-variants.ts";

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

function imageCacheKey(args: {
  source: Uint8Array;
  format: ImageFormat;
  formats: readonly ImageFormat[];
  widths: number[];
  quality: number;
}): string {
  const sourceHash = createHash("sha256").update(args.source).digest("hex");
  return createHash("sha256")
    .update(
      `${sourceHash}|${args.format}|${args.formats.join(",")}|${args.widths.join(",")}|${args.quality}|v${IMAGE_CACHE_VERSION}`,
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

interface PreparedSourceImage {
  cache: { dir: string; key: string } | null;
  cached: boolean;
  file: string;
  format: ImageFormat;
  generated: GeneratedVariants | null;
  sourcePath: string;
}

async function prepareSourceImage(args: {
  cacheDir: string | null;
  file: string;
  format: ImageFormat;
  imagesAbs: string;
  formats: readonly ImageFormat[];
  quality: number;
  stagingDir: string;
  widths: number[];
}): Promise<PreparedSourceImage> {
  const { cacheDir, file, format, formats, imagesAbs, quality, stagingDir, widths } = args;
  const sourcePath = join(imagesAbs, file);
  const source = await readFile(sourcePath);
  const cache =
    cacheDir === null
      ? null
      : { dir: cacheDir, key: imageCacheKey({ format, formats, quality, source, widths }) };
  const hit = cache === null ? null : await readImageCache(cache.dir, cache.key);
  const generated =
    cache !== null &&
    hit !== null &&
    (await copyImageCache({ dir: cache.dir, files: hit.files, key: cache.key, stagingDir }))
      ? hit
      : null;
  return { cache, cached: generated !== null, file, format, generated, sourcePath };
}

async function generateInProcess(args: {
  prepared: PreparedSourceImage;
  formats: readonly ImageFormat[];
  quality: number;
  stagingDir: string;
  transformer: ImageTransformer;
  widths: number[];
}): Promise<GeneratedVariants> {
  const { prepared } = args;
  const source = await readFile(prepared.sourcePath);
  const decoded = await args.transformer.decode(source, prepared.format);
  const generated = await generateVariants({
    decoded,
    file: prepared.file,
    format: prepared.format,
    formats: args.formats,
    quality: args.quality,
    stagingDir: args.stagingDir,
    transformer: args.transformer,
    widths: args.widths,
  });
  return generated;
}

async function generateMisses(args: {
  misses: PreparedSourceImage[];
  formats: readonly ImageFormat[];
  quality: number;
  stagingDir: string;
  transformer: ImageTransformer;
  widths: number[];
}): Promise<void> {
  const { formats, misses, quality, stagingDir, transformer, widths } = args;
  const workerUrl = transformer === defaultImageTransformer ? imageWorkerUrl() : null;
  const workerCount = imageWorkerCount(misses.length);
  if (workerUrl !== null && misses.length > 1 && workerCount > 1) {
    const tasks: ImageWorkerTask[] = misses.map((prepared) => ({
      file: prepared.file,
      format: prepared.format,
      formats: [...formats],
      quality,
      sourcePath: prepared.sourcePath,
      stagingDir,
      widths,
    }));
    const results = await runWorkerPool<GeneratedVariants>({
      tasks,
      workerCount,
      workerUrl,
    });
    for (const [index, prepared] of misses.entries()) {
      prepared.generated = results[index] as GeneratedVariants;
    }
    return;
  }
  await Promise.all(
    misses.map(async (prepared) => {
      prepared.generated = await generateInProcess({
        formats,
        prepared,
        quality,
        stagingDir,
        transformer,
        widths,
      });
    }),
  );
}

async function finishSourceImage(args: {
  prepared: PreparedSourceImage;
  stagingDir: string;
}): Promise<{ entry: ImageManifestEntry; file: string; files: string[] }> {
  const { prepared, stagingDir } = args;
  const generated = prepared.generated as GeneratedVariants;
  if (prepared.cache !== null && !prepared.cached) {
    await writeImageCache({
      dir: prepared.cache.dir,
      generated,
      key: prepared.cache.key,
      stagingDir,
    });
  }
  await copyFileWithDirs(prepared.sourcePath, join(stagingDir, "images", prepared.file));
  return {
    entry: generated.entry,
    file: prepared.file,
    files: [...generated.files, `images/${prepared.file}`],
  };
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
    const formats: ImageFormat[] = config.images?.formats ?? ["webp"];
    const cacheDir = imageCacheDir(root, transformer);
    const prepared = await Promise.all(
      sources.map(async ({ file, format }) => {
        const item = await prepareSourceImage({
          cacheDir,
          file,
          format,
          formats,
          imagesAbs,
          quality,
          stagingDir,
          widths,
        });
        return item;
      }),
    );
    await generateMisses({
      formats,
      misses: prepared.filter((item) => item.generated === null),
      quality,
      stagingDir,
      transformer,
      widths,
    });
    const generated = await Promise.all(
      prepared.map(async (item) => {
        const done = await finishSourceImage({ prepared: item, stagingDir });
        return done;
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
