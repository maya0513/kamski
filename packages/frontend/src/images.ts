import { defaultImageTransformer as fallbackTransformer } from "./image-codecs.ts";
import type { ImageFormat, ImageTransformer } from "./render/image.ts";

export type { DecodedImage, ImageFormat, ImageTransformer } from "./render/image.ts";

export { defaultImageTransformer, imageFormatFromPath } from "./image-codecs.ts";

export interface TransformImageOptions {
  from: ImageFormat;
  to?: ImageFormat;
  width?: number;
  quality?: number;
  transformer?: ImageTransformer;
}

export async function transformImage(
  data: Uint8Array,
  options: TransformImageOptions,
): Promise<Uint8Array> {
  const transformer = options.transformer ?? fallbackTransformer,
    decoded = await transformer.decode(data, options.from),
    resized =
      options.width === undefined || options.width >= decoded.width
        ? decoded
        : await transformer.resize(decoded, options.width);
  return transformer.encode(resized, options.to ?? options.from, options.quality ?? 80);
}

export function imageContentType(format: ImageFormat): string {
  return format === "jpeg" ? "image/jpeg" : `image/${format}`;
}
