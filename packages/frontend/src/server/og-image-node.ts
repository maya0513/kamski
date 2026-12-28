import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { ResolvedKamskiConfig } from "../config.ts";
import type { OgImageOptions } from "../render/og-image.ts";
import { createOgImageRenderer, type OgImageRenderer, type ResvgModule } from "../render/og-png.ts";

export async function readOgImageFonts(
  root: string,
  config: ResolvedKamskiConfig,
): Promise<Uint8Array[] | undefined> {
  if (config.ogImage === undefined) {
    return undefined;
  }
  const fonts = await Promise.all(
    config.ogImage.fonts.map(async (font) => {
      try {
        const bytes = await readFile(join(root, font));
        return bytes;
      } catch {
        throw new Error(`the declared font file ${font} cannot be read`);
      }
    }),
  );
  return fonts;
}

export function resolveOgImageResvgFiles(
  resolve: (specifier: string) => string = createRequire(import.meta.url).resolve,
): { modulePath: string; wasmPath: string } {
  try {
    const wasmPath = resolve("@resvg/resvg-wasm/index_bg.wasm");
    return {
      modulePath: join(dirname(wasmPath), "index.mjs"),
      wasmPath,
    };
  } catch {
    throw new Error(
      "ogImage rendering requires the optional dependency @resvg/resvg-wasm: install it to render share images",
    );
  }
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function isPng(bytes: Uint8Array): boolean {
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte);
}

export async function loadOgImageRenderer(
  root: string,
  config: ResolvedKamskiConfig,
): Promise<OgImageRenderer | undefined> {
  const fonts = await readOgImageFonts(root, config);
  if (fonts === undefined) {
    return undefined;
  }
  const { wasmPath } = resolveOgImageResvgFiles(),
    [resvg, wasm] = await Promise.all([
      import("@resvg/resvg-wasm") as Promise<ResvgModule>,
      readFile(wasmPath),
    ]),
    render = createOgImageRenderer({ fonts, resvg, wasm }),
    fontKey = createHash("sha256")
      .update(fonts.map((font) => createHash("sha256").update(font).digest("hex")).join(":"))
      .digest("hex"),
    cacheDir = join(root, "node_modules", ".cache", "kamski", "og"),
    memory = new Map<string, Uint8Array>();
  return async (options: OgImageOptions) => {
    const key = createHash("sha256")
        .update(JSON.stringify([fontKey, options.title, options.description, options.site]))
        .digest("hex"),
      cached = memory.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const cachePath = join(cacheDir, `${key}.png`);
    try {
      const fromDisk = new Uint8Array(await readFile(cachePath));
      if (isPng(fromDisk)) {
        memory.set(key, fromDisk);
        return fromDisk;
      }
    } catch {
      memory.delete(key);
    }
    const png = await render(options);
    memory.set(key, png);
    try {
      await mkdir(cacheDir, { recursive: true });
      await writeFile(cachePath, png);
    } catch {
      memory.set(key, png);
    }
    return png;
  };
}
