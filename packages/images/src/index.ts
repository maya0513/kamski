import { defaultImageTransformer as fallbackTransformer } from "./codecs.ts";
import { cropImage, type CropPosition } from "./crop.ts";
import type { ImageFormat, ImageTransformer } from "./types.ts";

export type { DecodedImage, ImageFormat, ImageTransformer } from "./types.ts";

export { defaultImageTransformer, imageFormatFromPath } from "./codecs.ts";
export { cropImage, type CropPosition } from "./crop.ts";

export interface TransformImageOptions {
  from: ImageFormat;
  to?: ImageFormat;
  width?: number;
  height?: number;
  position?: CropPosition;
  quality?: number;
  transformer?: ImageTransformer;
}

export async function transformImage(
  data: Uint8Array,
  options: TransformImageOptions,
): Promise<Uint8Array> {
  const transformer = options.transformer ?? fallbackTransformer,
    decoded = await transformer.decode(data, options.from),
    cropped =
      options.width !== undefined && options.height !== undefined
        ? cropImage(decoded, {
            height: options.height,
            width: options.width,
            ...(options.position === undefined ? {} : { position: options.position }),
          })
        : decoded,
    resized =
      options.width === undefined || options.width >= cropped.width
        ? cropped
        : await transformer.resize(cropped, options.width);
  return transformer.encode(resized, options.to ?? options.from, options.quality ?? 80);
}

export function imageContentType(format: ImageFormat): string {
  return format === "jpeg" ? "image/jpeg" : `image/${format}`;
}
