import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { KamskiConfig } from "../config.ts";
import type { OgImageOptions } from "../render/og-image.ts";
import { createOgImageRenderer, type OgImageRenderer, type ResvgModule } from "../render/og-png.ts";

const nodeRequire = createRequire(import.meta.url);

export interface OgImageResvgFiles {
  modulePath: string;
  wasmPath: string;
}

export function resolveOgImageResvgFiles(
  resolve: (specifier: string) => string = (specifier) => nodeRequire.resolve(specifier),
): OgImageResvgFiles {
  try {
    const wasmPath = resolve("@resvg/resvg-wasm/index_bg.wasm");
    return {
      modulePath: join(dirname(wasmPath), "index.mjs"),
      wasmPath,
    };
  } catch {
    throw new Error(
      "kamski ogImage: rendering the share image requires the optional dependency @resvg/resvg-wasm: install it in the app, or remove the ogImage declaration",
    );
  }
}

export async function readOgImageFonts(
  root: string,
  config: KamskiConfig,
): Promise<Uint8Array[] | undefined> {
  if (config.ogImage === undefined) {
    return undefined;
  }
  const fonts = await Promise.all(
    config.ogImage.fonts.map(async (font) => {
      try {
        return new Uint8Array(await readFile(join(root, font)));
      } catch {
        throw new Error(
          `kamski ogImage: the declared font file ${font} cannot be read: declare an existing font file in ogImage.fonts in kamski.config.ts`,
        );
      }
    }),
  );
  return fonts;
}

const OG_CACHE_VERSION = "1";
const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

function ogCacheKey(fonts: readonly Uint8Array[], options: OgImageOptions): string {
  const hash = createHash("sha256");
  hash.update(`v${OG_CACHE_VERSION}|${JSON.stringify(options)}`);
  for (const font of fonts) {
    hash.update(createHash("sha256").update(font).digest());
  }
  return hash.digest("hex");
}

async function readOgCache(path: string): Promise<Uint8Array | null> {
  try {
    const png = new Uint8Array(await readFile(path));
    return png.length > PNG_SIGNATURE.length &&
      PNG_SIGNATURE.every((byte, index) => png[index] === byte)
      ? png
      : null;
  } catch {
    return null;
  }
}

export async function loadOgImageRenderer(
  root: string,
  config: KamskiConfig,
): Promise<OgImageRenderer | undefined> {
  const fonts = await readOgImageFonts(root, config);
  if (fonts === undefined) {
    return undefined;
  }
  const cacheDir = existsSync(join(root, "node_modules"))
    ? join(root, "node_modules", ".cache", "kamski", "og")
    : null;
  const declaredFonts = fonts;
  let renderer: Promise<OgImageRenderer> | null = null;
  async function loadRenderer(): Promise<OgImageRenderer> {
    renderer ??= (async (): Promise<OgImageRenderer> => {
      const files = resolveOgImageResvgFiles();
      const resvg = (await import("@resvg/resvg-wasm")) as ResvgModule;
      const wasm = new Uint8Array(await readFile(files.wasmPath));
      return createOgImageRenderer({ fonts: declaredFonts, resvg, wasm });
    })();
    const loaded = await renderer;
    return loaded;
  }
  const memo = new Map<string, Promise<Uint8Array>>();
  return async (options: OgImageOptions): Promise<Uint8Array> => {
    const key = ogCacheKey(declaredFonts, options);
    const pending =
      memo.get(key) ??
      (async (): Promise<Uint8Array> => {
        const cachePath = cacheDir === null ? null : join(cacheDir, `${key}.png`);
        const cached = cachePath === null ? null : await readOgCache(cachePath);
        if (cached !== null) {
          return cached;
        }
        const png = await (await loadRenderer())(options);
        if (cacheDir !== null && cachePath !== null) {
          await mkdir(cacheDir, { recursive: true })
            .then(async (): Promise<void> => {
              await writeFile(cachePath, png);
            })
            .catch(() => null);
        }
        return png;
      })();
    memo.set(key, pending);
    const png = await pending;
    return png;
  };
}
