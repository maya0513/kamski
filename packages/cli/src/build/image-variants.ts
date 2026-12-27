import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { writeFileWithDirs } from "@kamski-js/core/node";
import {
  type DecodedImage,
  type ImageFormat,
  type ImageTransformer,
  defaultImageTransformer,
} from "@kamski-js/images";
import type { ImageManifestEntry } from "@kamski-js/frontend/internal/build";
import { loadImageTransformer } from "./image-transformer.ts";

export interface GeneratedVariants {
  entry: ImageManifestEntry;
  files: string[];
}

function variantFileName(sourceFile: string, width: number, format: ImageFormat): string {
  const base = sourceFile.replace(/\.[^.]+$/u, "");
  const ext = format === "jpeg" ? "jpg" : format;
  return `${base}-${width}w.${ext}`;
}

export async function generateVariants(args: {
  file: string;
  format: ImageFormat;
  decoded: DecodedImage;
  transformer: ImageTransformer;
  widths: number[];
  quality: number;
  formats: readonly ImageFormat[];
  stagingDir: string;
}): Promise<GeneratedVariants> {
  const { decoded, file, format, quality, stagingDir, transformer } = args;
  const targets = [...args.widths.filter((width) => width < decoded.width), decoded.width];
  const formats: ImageFormat[] = args.formats.includes(format)
    ? [...args.formats]
    : [...args.formats, format];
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

export interface ImageWorkerTask {
  file: string;
  format: ImageFormat;
  formats: ImageFormat[];
  quality: number;
  sourcePath: string;
  stagingDir: string;
  transformerPath: string | null;
  widths: number[];
}

let cachedTransformer: { path: string; promise: Promise<ImageTransformer> } | null = null;

async function workerTransformer(transformerPath: string | null): Promise<ImageTransformer> {
  if (transformerPath === null) {
    return defaultImageTransformer;
  }
  if (cachedTransformer?.path !== transformerPath) {
    cachedTransformer = {
      path: transformerPath,
      promise: loadImageTransformer(transformerPath, transformerPath),
    };
  }
  const transformer = await cachedTransformer.promise;
  return transformer;
}

export async function runImageWorkerTask(task: ImageWorkerTask): Promise<GeneratedVariants> {
  const transformer = await workerTransformer(task.transformerPath);
  const source = await readFile(task.sourcePath);
  const decoded = await transformer.decode(source, task.format);
  const generated = await generateVariants({
    decoded,
    file: task.file,
    format: task.format,
    formats: task.formats,
    quality: task.quality,
    stagingDir: task.stagingDir,
    transformer,
    widths: task.widths,
  });
  return generated;
}
