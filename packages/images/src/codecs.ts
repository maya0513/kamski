import type sharp from "sharp";
import type { DecodedImage, ImageFormat, ImageTransformer } from "./types.ts";

type SharpFactory = typeof sharp;

const FORMAT_BY_EXTENSION: Record<string, ImageFormat> = {
  avif: "avif",
  jpeg: "jpeg",
  jpg: "jpeg",
  png: "png",
  webp: "webp",
};

export function imageFormatFromPath(path: string): ImageFormat | null {
  const dot = path.lastIndexOf(".");
  if (dot === -1) {
    return null;
  }
  return FORMAT_BY_EXTENSION[path.slice(dot + 1).toLowerCase()] ?? null;
}

export function imageContentType(format: ImageFormat): string {
  return `image/${format}`;
}

const sharpCache: { promise?: Promise<SharpFactory> | undefined } = {};

async function loadSharp(): Promise<SharpFactory> {
  sharpCache.promise ??= import("sharp")
    .then((module) => module.default)
    .catch(() => {
      sharpCache.promise = undefined;
      throw new Error(
        "kamski images: the default image transformer requires the optional dependency sharp: install it, or configure images.transformer with your own transformer",
      );
    });
  const factory = await sharpCache.promise;
  return factory;
}

function rawInput(factory: SharpFactory, image: DecodedImage): ReturnType<SharpFactory> {
  return factory(Buffer.from(image.data), {
    raw: { channels: 4, height: image.height, width: image.width },
  });
}

async function toDecoded(pipeline: ReturnType<SharpFactory>): Promise<DecodedImage> {
  const { data, info } = await pipeline.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return {
    data: new Uint8ClampedArray(data),
    height: info.height,
    width: info.width,
  };
}

export const defaultImageTransformer: ImageTransformer = {
  async decode(data: Uint8Array, format: ImageFormat): Promise<DecodedImage> {
    const factory = await loadSharp();
    const metadata = await factory(data).metadata();
    const actual = metadata.format === "heif" ? "avif" : metadata.format;
    if (actual !== format) {
      throw new Error(`kamski images: image data is ${actual}, not the declared ${format}`);
    }
    return toDecoded(factory(data).rotate());
  },
  async resize(image: DecodedImage, targetWidth: number): Promise<DecodedImage> {
    const factory = await loadSharp();
    return toDecoded(rawInput(factory, image).resize({ width: targetWidth }));
  },
  async encode(image: DecodedImage, format: ImageFormat, quality: number): Promise<Uint8Array> {
    const factory = await loadSharp();
    const pipeline = rawInput(factory, image);
    if (format === "jpeg") {
      return new Uint8Array(
        await pipeline.removeAlpha().jpeg({ mozjpeg: true, quality }).toBuffer(),
      );
    }
    if (format === "webp") {
      return new Uint8Array(await pipeline.webp({ effort: 4, quality }).toBuffer());
    }
    if (format === "avif") {
      return new Uint8Array(
        await pipeline.avif({ chromaSubsampling: "4:2:0", effort: 2, quality }).toBuffer(),
      );
    }
    return new Uint8Array(await pipeline.png().toBuffer());
  },
};
