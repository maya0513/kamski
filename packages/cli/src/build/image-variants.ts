import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  defaultImageTransformer,
  type ImageFormat,
  type ImageTransformer,
} from "@kamski-js/images";
import type { ImageManifestEntry, ImageVariant } from "./image-cache.ts";
import { loadImageTransformer } from "./image-transformer.ts";

export interface ImageWorkerTask {
  data?: Uint8Array | undefined;
  file: string;
  format: ImageFormat;
  formats: readonly ("avif" | "webp")[];
  quality: number;
  sourcePath: string;
  stagingDir: string;
  transformerLabel?: string | undefined;
  transformerPath: string | null;
  widths: readonly number[];
}

export interface ImageWorkerResult {
  entry: ImageManifestEntry;
  files: string[];
}

const transformerCache = new Map<string, Promise<ImageTransformer>>();

async function transformerFor(task: ImageWorkerTask): Promise<ImageTransformer> {
  if (task.transformerPath === null) {
    return defaultImageTransformer;
  }
  let cached = transformerCache.get(task.transformerPath);
  if (cached === undefined) {
    cached = loadImageTransformer(
      task.transformerPath,
      task.transformerLabel ?? task.transformerPath,
    );
    transformerCache.set(task.transformerPath, cached);
  }
  return cached;
}

function variantFile(file: string, width: number, format: ImageFormat): string {
  const dot = file.lastIndexOf(".");
  const stem = dot === -1 ? file : file.slice(0, dot);
  const extension = format === "jpeg" ? "jpg" : format;
  return `${stem}-${width}w.${extension}`;
}

export async function runImageWorkerTask(task: ImageWorkerTask): Promise<ImageWorkerResult> {
  const transformer = await transformerFor(task);
  const data = task.data ?? new Uint8Array(await readFile(task.sourcePath));
  const image = await transformer.decode(data, task.format);
  const targetWidths = [...new Set(task.widths.filter((width) => width < image.width))].toSorted(
    (a, b) => a - b,
  );
  const formats: ImageFormat[] = [...task.formats];
  if (!formats.includes(task.format)) {
    formats.push(task.format);
  }
  const variants: ImageVariant[] = [];
  const files: string[] = [];
  const resizedByWidth = new Map<number, typeof image>();
  const writeVariant = async (width: number, format: ImageFormat, file: string): Promise<void> => {
    let resized = resizedByWidth.get(width);
    if (resized === undefined) {
      resized = width === image.width ? image : await transformer.resize(image, width);
      resizedByWidth.set(width, resized);
    }
    const encoded = await transformer.encode(resized, format, task.quality);
    const target = join(task.stagingDir, "images", file);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, encoded);
    variants.push({ format, src: `/images/${file}`, width });
    files.push(`images/${file}`);
  };
  for (const width of targetWidths) {
    for (const format of formats) {
      await writeVariant(width, format, variantFile(task.file, width, format));
    }
  }
  for (const format of formats) {
    const file = format === task.format ? task.file : variantFile(task.file, image.width, format);
    await writeVariant(image.width, format, file);
  }
  files.splice(0, files.length, ...files.toSorted());
  return {
    entry: { height: image.height, variants, width: image.width },
    files,
  };
}
