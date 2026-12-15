import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { scanFiles } from "./build-helpers.ts";
import { quotedPath } from "./posix-path.ts";
import {
  copyImageCache,
  imageCacheDir,
  imageCacheKey,
  isObjectLike,
  readImageCache,
  writeImageCache,
} from "./image-cache.ts";
import { prepareRemoteSource } from "./image-remote.ts";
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

export interface GeneratedImages {
  manifest: ImageManifest;
  files: string[];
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
    throw new TypeError(
      `images.transformer module ${specifier} must export a transformer (a "transformer" named export or a default export) with decode/resize/encode functions`,
    );
  }
  return candidate;
}

function normalizedWidths(config: KamskiConfig): number[] {
  const widths = config.images?.widths ?? DEFAULT_IMAGE_WIDTHS;
  return [...new Set(widths)].toSorted((a, b) => a - b);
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
  sourcePath: string;
  sourceBytes?: Uint8Array;
  formats: readonly ImageFormat[];
  quality: number;
  stagingDir: string;
  widths: number[];
}): Promise<PreparedSourceImage> {
  const { cacheDir, file, format, formats, quality, sourcePath, stagingDir, widths } = args;
  const source = args.sourceBytes ?? (await readFile(sourcePath));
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
    "// Image manifest generated by kamski build. Do not edit by hand.",
    `import type { ImageManifest } from ${quotedPath(from)};`,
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
  const localSources = scanned.flatMap((file) => {
    const format = imageFormatFromPath(file);
    return format === null ? [] : [{ file, format, remoteUrl: undefined as string | undefined }];
  });
  const remoteSources = Object.entries(config.images?.remote ?? {}).map(([file, remoteUrl]) => {
    if (localSources.some((source) => source.file === file)) {
      throw new Error(
        `remote image "${file}" collides with the local image of the same name: rename one of them`,
      );
    }
    return { file, format: imageFormatFromPath(file) as ImageFormat, remoteUrl };
  });
  const sources = [...localSources, ...remoteSources];
  const manifest: Record<string, ImageManifestEntry> = {};
  const written: string[] = [];
  if (sources.length > 0) {
    const transformer = await resolveImageTransformer(root, config);
    const widths = normalizedWidths(config);
    const quality = config.images?.quality ?? DEFAULT_IMAGE_QUALITY;
    const formats: ImageFormat[] = config.images?.formats ?? ["webp"];
    const cacheDir = imageCacheDir(root, transformer);
    const prepared = await Promise.all(
      sources.map(async ({ file, format, remoteUrl }) => {
        const remote =
          remoteUrl === undefined
            ? null
            : await prepareRemoteSource({ file, stagingDir, url: remoteUrl });
        const sourcePath = remote?.sourcePath ?? join(imagesAbs, file);
        const sourceBytes = remote?.sourceBytes;
        const item = await prepareSourceImage({
          cacheDir,
          file,
          format,
          formats,
          quality,
          sourcePath,
          ...(sourceBytes === undefined ? {} : { sourceBytes }),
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
