import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import type { ResolvedKamskiConfig } from "@kamski-js/frontend/internal";
import {
  defaultImageTransformer,
  imageFormatFromPath,
  type ImageTransformer,
} from "@kamski-js/images";
import {
  readImageCache,
  restoreImageCache,
  writeImageCache,
  type ImageManifestEntry,
} from "./image-cache.ts";
import { imageWorkerCount, imageWorkerUrl, runWorkerPool } from "./image-pool.ts";
import { fetchRemoteImage } from "./image-remote.ts";
import { loadImageTransformer } from "./image-transformer.ts";
import { imageTransformerHash } from "./image-transformer-hash.ts";
import {
  runImageWorkerTask,
  type ImageWorkerResult,
  type ImageWorkerTask,
} from "./image-variants.ts";
import { toPosix } from "./shared.ts";

export async function resolveImageTransformer(
  root: string,
  config: ResolvedKamskiConfig,
): Promise<ImageTransformer> {
  const declared = config.images?.transformer;
  if (declared === undefined) {
    return defaultImageTransformer;
  }
  return loadImageTransformer(join(root, declared), declared);
}

const DEFAULT_WIDTHS = [320, 640, 960, 1280];
const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif"];

async function scanImages(dir: string): Promise<string[]> {
  const files: string[] = [];
  const walk = async (current: string): Promise<void> => {
    let entries;
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
      } else if (
        entry.isFile() &&
        IMAGE_EXTENSIONS.some((extension) => entry.name.toLowerCase().endsWith(extension))
      ) {
        files.push(toPosix(relative(dir, path)));
      }
    }
  };
  await walk(dir);
  return files.toSorted();
}

export interface GenerateImagesResult {
  files: string[];
  manifest: Record<string, ImageManifestEntry>;
  notes: string[];
}

interface GenerateImagesArgs {
  config: ResolvedKamskiConfig;
  frameworkInternal: string;
  manifestFile: string;
  root: string;
  stagingDir: string;
}

async function prepareImages(args: GenerateImagesArgs) {
  const { config, root, stagingDir } = args;
  const imagesDir = join(root, config.imagesDir);
  const localFiles = await scanImages(imagesDir);
  const remote = config.images?.remote ?? {};
  for (const name of Object.keys(remote)) {
    if (localFiles.includes(name)) {
      throw new Error(
        `remote image "${name}" collides with the local image ${config.imagesDir}/${name}: rename one of them`,
      );
    }
  }
  const widths = config.images?.widths ?? DEFAULT_WIDTHS;
  const quality = config.images?.quality ?? 80;
  const formats = config.images?.formats ?? ["webp"];
  const transformer = config.images?.transformer;
  const transformerPath = transformer === undefined ? null : join(root, transformer);
  if (transformerPath !== null) {
    await loadImageTransformer(transformerPath, transformer as string);
  }
  const transformerHash =
    transformerPath === null ? "default" : await imageTransformerHash(transformerPath);
  const cacheDir = existsSync(join(root, "node_modules"))
    ? join(root, "node_modules", ".cache", "kamski", "images")
    : null;
  interface Pending {
    cacheKey: string | null;
    file: string;
    task: ImageWorkerTask;
  }
  const manifest: Record<string, ImageManifestEntry> = {};
  const allFiles: string[] = [];
  const pending: Pending[] = [];
  const sources: { data: Uint8Array | undefined; file: string; sourcePath: string }[] =
    localFiles.map((file) => ({
      data: undefined,
      file,
      sourcePath: join(imagesDir, file),
    }));
  for (const [name, url] of Object.entries(remote)) {
    sources.push({
      data: await fetchRemoteImage(name, url),
      file: name,
      sourcePath: join(imagesDir, name),
    });
  }
  sources.splice(0, sources.length, ...sources.toSorted((a, b) => a.file.localeCompare(b.file)));
  for (const source of sources) {
    const format = imageFormatFromPath(source.file);
    if (format === null) {
      continue;
    }
    const data = source.data ?? new Uint8Array(await readFile(source.sourcePath));
    const cacheKey =
      cacheDir === null
        ? null
        : createHash("sha256")
            .update(
              JSON.stringify({
                data: createHash("sha256").update(data).digest("hex"),
                file: source.file,
                format,
                formats,
                quality,
                transformerHash,
                widths,
              }),
            )
            .digest("hex");
    if (cacheDir !== null && cacheKey !== null) {
      const cached = await readImageCache(cacheDir, cacheKey);
      if (
        cached !== null &&
        (await restoreImageCache({ cacheDir, cached, key: cacheKey, stagingDir }))
      ) {
        manifest[source.file] = cached.entry;
        allFiles.push(...cached.files);
        continue;
      }
    }
    pending.push({
      cacheKey,
      file: source.file,
      task: {
        data: source.data,
        file: source.file,
        format,
        formats,
        quality,
        sourcePath: source.sourcePath,
        stagingDir,
        transformerLabel: config.images?.transformer,
        transformerPath,
        widths,
      },
    });
  }
  return { allFiles, cacheDir, manifest, pending, stagingDir };
}

export async function generateImages(args: GenerateImagesArgs): Promise<GenerateImagesResult> {
  const { allFiles, cacheDir, manifest, pending, stagingDir } = await prepareImages(args);
  let results: ImageWorkerResult[];
  const workerUrl = pending.length > 1 ? imageWorkerUrl() : null;
  try {
    if (workerUrl !== null && pending.length > 1) {
      results = await runWorkerPool<ImageWorkerResult>({
        tasks: pending.map((entry) => entry.task),
        workerCount: imageWorkerCount(pending.length),
        workerUrl,
      });
    } else {
      results = [];
      for (const entry of pending) {
        results.push(await runImageWorkerTask(entry.task));
      }
    }
  } catch (error) {
    await rm(join(stagingDir, "images"), { force: true, recursive: true });
    throw error;
  }
  for (const [index, entry] of pending.entries()) {
    const result = results[index] as ImageWorkerResult;
    manifest[entry.file] = result.entry;
    allFiles.push(...result.files);
    if (cacheDir !== null && entry.cacheKey !== null) {
      await writeImageCache({
        cacheDir,
        entry: result.entry,
        files: result.files,
        key: entry.cacheKey,
        stagingDir,
      });
    }
  }
  const sortedManifest: Record<string, ImageManifestEntry> = {};
  for (const file of Object.keys(manifest).toSorted()) {
    sortedManifest[file] = manifest[file] as ImageManifestEntry;
  }
  await mkdir(dirname(args.manifestFile), { recursive: true });
  await writeFile(
    args.manifestFile,
    [
      "// Image manifest generated by kamski build. Do not edit by hand.",
      `import type { ImageManifest } from ${JSON.stringify(toPosix(args.frameworkInternal))};`,
      `export const imageManifest: ImageManifest = ${JSON.stringify(sortedManifest)};`,
      "",
    ].join("\n"),
  );
  return { files: [...new Set(allFiles)].toSorted(), manifest: sortedManifest, notes: [] };
}
