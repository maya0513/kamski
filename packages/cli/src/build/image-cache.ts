import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isRecord } from "./shared.ts";

export interface ImageVariant {
  format: string;
  src: string;
  width: number;
}

export interface ImageManifestEntry {
  height: number;
  variants: ImageVariant[];
  width: number;
}

export interface CachedImage {
  entry: ImageManifestEntry;
  files: string[];
}

function isVariant(value: unknown): value is ImageVariant {
  return (
    isRecord(value) &&
    ["avif", "jpeg", "jpg", "png", "webp"].includes(value.format as string) &&
    typeof value.src === "string" &&
    typeof value.width === "number"
  );
}

export async function readImageCache(cacheDir: string, key: string): Promise<CachedImage | null> {
  try {
    const parsed = JSON.parse(await readFile(join(cacheDir, key, "meta.json"), "utf8")) as unknown;
    if (!isRecord(parsed) || !isRecord(parsed.entry) || !Array.isArray(parsed.files)) {
      return null;
    }
    const { entry, files } = parsed;
    if (
      typeof entry.width !== "number" ||
      typeof entry.height !== "number" ||
      !Array.isArray(entry.variants) ||
      !entry.variants.every(isVariant) ||
      !files.every((file) => typeof file === "string")
    ) {
      return null;
    }
    return {
      entry: {
        height: entry.height,
        variants: entry.variants,
        width: entry.width,
      },
      files,
    };
  } catch {
    return null;
  }
}

export async function restoreImageCache(args: {
  cacheDir: string;
  cached: CachedImage;
  key: string;
  stagingDir: string;
}): Promise<boolean> {
  try {
    for (const file of args.cached.files) {
      const target = join(args.stagingDir, file);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(args.cacheDir, args.key, file), target);
    }
    return true;
  } catch {
    return false;
  }
}

export async function writeImageCache(args: {
  cacheDir: string;
  entry: ImageManifestEntry;
  files: string[];
  key: string;
  stagingDir: string;
}): Promise<void> {
  try {
    const dir = join(args.cacheDir, args.key);
    for (const file of args.files) {
      const target = join(dir, file);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(join(args.stagingDir, file), target);
    }
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, "meta.json"),
      `${JSON.stringify({ entry: args.entry, files: args.files })}\n`,
    );
  } catch {}
}
