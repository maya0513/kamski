import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { KamskiConfig } from "../config.ts";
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

export async function loadOgImageRenderer(
  root: string,
  config: KamskiConfig,
): Promise<OgImageRenderer | undefined> {
  const fonts = await readOgImageFonts(root, config);
  if (fonts === undefined) {
    return undefined;
  }
  const files = resolveOgImageResvgFiles();
  const resvg = (await import("@resvg/resvg-wasm")) as ResvgModule;
  const wasm = new Uint8Array(await readFile(files.wasmPath));
  return createOgImageRenderer({ fonts, resvg, wasm });
}
