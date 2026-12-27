import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { copyFileWithDirs } from "@kamski-js/core/node";
import type { ImageFormat } from "@kamski-js/images";
import type { ImageManifestEntry } from "@kamski-js/frontend/internal/build";

const IMAGE_CACHE_VERSION = "2";

export function isObjectLike(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function imageCacheKey(args: {
  source: Uint8Array;
  format: ImageFormat;
  formats: readonly ImageFormat[];
  widths: number[];
  quality: number;
  transformerKey: string;
}): string {
  const sourceHash = createHash("sha256").update(args.source).digest("hex");
  return createHash("sha256")
    .update(
      `${sourceHash}|${args.format}|${args.formats.join(",")}|${args.widths.join(",")}|${args.quality}|${args.transformerKey}|v${IMAGE_CACHE_VERSION}`,
    )
    .digest("hex");
}

export function imageCacheDir(root: string): string | null {
  return existsSync(join(root, "node_modules"))
    ? join(root, "node_modules", ".cache", "kamski", "images")
    : null;
}

export interface ImageCacheMeta {
  entry: ImageManifestEntry;
  files: string[];
}

export async function readImageCache(dir: string, key: string): Promise<ImageCacheMeta | null> {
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
      )
    ) {
      return null;
    }
    const variants: ImageManifestEntry["variants"] = [];
    for (const variant of entry.variants) {
      if (
        !isObjectLike(variant) ||
        (variant.format !== "png" &&
          variant.format !== "jpeg" &&
          variant.format !== "webp" &&
          variant.format !== "avif") ||
        typeof variant.src !== "string" ||
        !variant.src.startsWith("/images/") ||
        variant.src.includes("..") ||
        typeof variant.width !== "number"
      ) {
        return null;
      }
      variants.push({ format: variant.format, src: variant.src, width: variant.width });
    }
    return {
      entry: { height: entry.height, variants, width: entry.width },
      files: [...meta.files] as string[],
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

export async function copyImageCache(args: {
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

export async function writeImageCache(args: {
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
