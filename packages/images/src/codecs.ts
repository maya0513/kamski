import type sharp from "sharp";
import type { DecodedImage, ImageFormat, ImageTransformer } from "./types.ts";

export function imageFormatFromPath(path: string): ImageFormat | null {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) {
    return "png";
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "jpeg";
  }
  if (lower.endsWith(".webp")) {
    return "webp";
  }
  if (lower.endsWith(".avif")) {
    return "avif";
  }
  return null;
}

type SharpFactory = typeof sharp;
type SharpInstance = ReturnType<SharpFactory>;

let sharpCache: Promise<SharpFactory> | null = null;

async function loadSharp(): Promise<SharpFactory> {
  sharpCache ??= (async (): Promise<SharpFactory> => {
    try {
      const mod = await import("sharp");
      return mod.default;
    } catch {
      throw new Error(
        "the default image transformer requires the optional dependency sharp: install it, or configure images.transformer with your own transformer",
      );
    }
  })();
  const sharp = await sharpCache;
  return sharp;
}

function rawInput(factory: SharpFactory, image: DecodedImage): SharpInstance {
  return factory(Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength), {
    raw: { channels: 4, height: image.height, width: image.width },
  });
}

async function rawOutput(pipeline: SharpInstance): Promise<DecodedImage> {
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
    height: info.height,
    width: info.width,
  };
}

export const defaultImageTransformer: ImageTransformer = {
  async decode(data, format) {
    const sharp = await loadSharp(),
      pipeline = sharp(data),
      metadata = await pipeline.metadata();
    const actual =
      metadata.format === "heif" && metadata.compression === "av1" ? "avif" : metadata.format;
    if (actual !== format) {
      throw new Error(
        `image data is ${actual}, not the declared ${format}: declare the format the file actually carries`,
      );
    }
    return rawOutput(pipeline.autoOrient());
  },
  async encode(image, format, quality) {
    const sharp = await loadSharp(),
      pipeline = rawInput(sharp, image);
    if (format === "avif") {
      return new Uint8Array(
        await pipeline.avif({ chromaSubsampling: "4:2:0", effort: 2, quality }).toBuffer(),
      );
    }
    if (format === "jpeg") {
      return new Uint8Array(
        await pipeline.removeAlpha().jpeg({ mozjpeg: true, quality }).toBuffer(),
      );
    }
    if (format === "png") {
      return new Uint8Array(await pipeline.png().toBuffer());
    }
    return new Uint8Array(await pipeline.webp({ effort: 4, quality }).toBuffer());
  },
  async resize(image, targetWidth) {
    const sharp = await loadSharp();
    return rawOutput(rawInput(sharp, image).resize({ kernel: "lanczos3", width: targetWidth }));
  },
};
