/**
 * ビルド時の画像パイプライン：images/ の元画像を走査し、幅ごとの
 * 変種と WebP 変種を生成して、寸法と変種の一覧を生成マニフェスト
 * （.kamski/images.ts）に固定する。
 *
 * 静的優先の思想に合わせ、変換は実行時ではなくビルド時にだけ
 * 行う。生成物は staging（.kamski/images/）に置き、ビルドが
 * dist/images/ へ写す。dev は staging から直接配信する。変換その
 * ものは変換器（image-codecs.ts の契約）の向こう側であり、設定
 * images.transformer で差し替えられる。
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { scanFiles } from "./build-helpers.ts";
import type { KamskiConfig } from "../config.ts";
import { defaultImageTransformer, imageFormatFromPath } from "./image-codecs.ts";
import type {
  DecodedImage,
  ImageFormat,
  ImageManifest,
  ImageManifestEntry,
  ImageTransformer,
} from "../render/image.ts";

/** 既定の変種の幅（px）。元画像より大きい幅は生成しない。 */
export const DEFAULT_IMAGE_WIDTHS: readonly number[] = [320, 640, 960, 1280];

/** 既定のエンコード品質（WebP／JPEG）。 */
export const DEFAULT_IMAGE_QUALITY = 80;

/**
 * 変種キャッシュの世代。変換結果のバイト列に影響する実装（コーデック
 * の初期化や変種の組み立て方）を変えたら上げる。キャッシュのキーは
 * 元画像の内容・形式・幅・品質とこの世代から作るため、世代が違う
 * 過去の成果物が混ざることはない。
 */
const IMAGE_CACHE_VERSION = "1";

export interface GeneratedImages {
  manifest: ImageManifest;
  /** Staging へ書いたファイル（staging 相対。"images/..." 始まり）。 */
  files: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTransformer(value: unknown): value is ImageTransformer {
  if (!isRecord(value) || !("decode" in value) || !("resize" in value) || !("encode" in value)) {
    return false;
  }
  return (
    typeof value.decode === "function" &&
    typeof value.resize === "function" &&
    typeof value.encode === "function"
  );
}

/**
 * 設定 images.transformer が指すアプリ提供の変換器を読み込む。
 * 契約（decode／resize／encode）を満たさなければ落とす。
 */
export async function resolveImageTransformer(
  root: string,
  config: KamskiConfig,
): Promise<ImageTransformer> {
  const specifier = config.images?.transformer;
  if (specifier === undefined) {
    return defaultImageTransformer;
  }
  // 動的 import の結果（モジュール名前空間）の形はここで固定し、
  // 取り出した候補そのものは isTransformer で実行時に検証する。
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
  // 変種の幅は、元より小さい設定幅と、元幅そのもの（最大の変種）。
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
        // 元画像そのものがこの変種である（ビルドが複写する）。
        return {
          file: null,
          variant: { format, src: `/images/${file}`, width },
        };
      }
      const name = variantFileName(file, width, targetFormat);
      const encoded = await transformer.encode(image, targetFormat, quality);
      const target = join(stagingDir, "images", name);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, encoded);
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

/** 変種キャッシュのキー（元画像の内容と変換条件の要約）。 */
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

/**
 * キャッシュの置き場。ビルドのたびに消える .kamski ではなく、
 * node_modules/.cache（Vite 等と同じ慣習）に置くことで、再ビルドで
 * 変換を丸ごと省けるようにする。node_modules の無い置き場では
 * キャッシュを使わない。
 */
function imageCacheDir(root: string, transformer: ImageTransformer): string | null {
  if (transformer !== defaultImageTransformer) {
    // 変換器が利用者提供の場合、その振る舞いはこちらでは要約できない
    // （同じ入力から同じ出力が返る保証を持てない）ため、キャッシュは
    // 既定の変換器のときだけ使う。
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

/** キャッシュを読む。無い・壊れている・形が違う場合は null（= 生成し直す）。 */
async function readImageCache(dir: string, key: string): Promise<ImageCacheMeta | null> {
  try {
    const meta: unknown = JSON.parse(await readFile(join(dir, key, "meta.json"), "utf8"));
    if (!isRecord(meta) || !isRecord(meta.entry)) {
      return null;
    }
    const { entry } = meta;
    if (
      typeof entry.width !== "number" ||
      typeof entry.height !== "number" ||
      !Array.isArray(entry.variants) ||
      !Array.isArray(meta.files)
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

/** キャッシュの変種を staging へ写す。途中で失敗したら false（= 生成し直す）。 */
async function copyImageCache(args: {
  dir: string;
  key: string;
  files: string[];
  stagingDir: string;
}): Promise<boolean> {
  try {
    await Promise.all(
      args.files.map(async (rel) => {
        const target = join(args.stagingDir, rel);
        await mkdir(dirname(target), { recursive: true });
        await copyFile(join(args.dir, args.key, rel), target);
      }),
    );
    return true;
  } catch {
    return false;
  }
}

/**
 * 生成した変種をキャッシュへ書く。キャッシュは最適化であり、
 * 書けなくても生成結果そのものは正しいため、失敗は握り潰す。
 */
async function writeImageCache(args: {
  dir: string;
  key: string;
  stagingDir: string;
  generated: { entry: ImageManifestEntry; files: string[] };
}): Promise<void> {
  try {
    const entryDir = join(args.dir, args.key);
    await Promise.all(
      args.generated.files.map(async (rel) => {
        const target = join(entryDir, rel);
        await mkdir(dirname(target), { recursive: true });
        await copyFile(join(args.stagingDir, rel), target);
      }),
    );
    await writeFile(
      join(entryDir, "meta.json"),
      `${JSON.stringify({ entry: args.generated.entry, files: args.generated.files })}\n`,
    );
  } catch {
    // キャッシュに書けない環境（読み取り専用の node_modules 等）では
    // 従来通りの生成だけが残る。
  }
}

/**
 * 画像を生成し、マニフェストファイルを書き出す。images/ が無い
 * アプリでは空のマニフェストだけを書く（生成エントリの import を
 * 常に解決できるようにするため）。
 */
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
        const source = await readFile(join(imagesAbs, file));
        const cache =
          cacheDir === null
            ? null
            : { dir: cacheDir, key: imageCacheKey({ format, quality, source, widths }) };
        const hit = cache === null ? null : await readImageCache(cache.dir, cache.key);
        if (
          cache !== null &&
          hit !== null &&
          (await copyImageCache({
            dir: cache.dir,
            files: hit.files,
            key: cache.key,
            stagingDir,
          }))
        ) {
          // キャッシュが使えた場合は、デコードも変換も行わない
          // （コーデックの初期化ごと省ける）。元画像の複写だけは
          // 従来通り行う。
          const original = join(stagingDir, "images", file);
          await mkdir(dirname(original), { recursive: true });
          await copyFile(join(imagesAbs, file), original);
          return { entry: hit.entry, file, files: [...hit.files, `images/${file}`] };
        }
        const decoded = await transformer.decode(source, format);
        const variants = await generateVariants({
          decoded,
          file,
          format,
          quality,
          stagingDir,
          transformer,
          widths,
        });
        if (cache !== null) {
          await writeImageCache({
            dir: cache.dir,
            generated: variants,
            key: cache.key,
            stagingDir,
          });
        }
        const original = join(stagingDir, "images", file);
        await mkdir(dirname(original), { recursive: true });
        await copyFile(join(imagesAbs, file), original);
        return { entry: variants.entry, file, files: [...variants.files, `images/${file}`] };
      }),
    );
    for (const item of generated) {
      manifest[item.file] = item.entry;
      written.push(...item.files);
    }
  }
  await mkdir(dirname(args.manifestFile), { recursive: true });
  await writeFile(
    args.manifestFile,
    [
      "// kamski build が生成する画像マニフェスト。手で編集しない。",
      `import type { ImageManifest } from ${JSON.stringify(args.frameworkInternal)};`,
      `export const imageManifest: ImageManifest = ${JSON.stringify(manifest, null, 2)};`,
      "",
    ].join("\n"),
  );
  return { files: written.toSorted(), manifest };
}
