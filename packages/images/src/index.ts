import { defaultImageTransformer } from "./codecs.ts";
import { assertDecodedImage, cropImage } from "./crop.ts";
import type { ImageFormat, ImageTransformer } from "./types.ts";

export { defaultImageTransformer, imageContentType, imageFormatFromPath } from "./codecs.ts";
export { cropImage, type CropTarget } from "./crop.ts";
export type { DecodedImage, ImageFormat, ImageTransformer } from "./types.ts";

export interface TransformImageOptions {
  readonly from: ImageFormat;
  readonly to?: ImageFormat;
  readonly width?: number;
  readonly height?: number;
  readonly position?: string;
  readonly quality?: number;
  readonly transformer?: ImageTransformer;
}

export async function transformImage(
  data: Uint8Array,
  options: TransformImageOptions,
): Promise<Uint8Array> {
  const { from, height, position, quality = 80, to, transformer, width } = options;
  if (width !== undefined && (!Number.isInteger(width) || width <= 0)) {
    throw new Error(`kamski images: transform width must be a positive integer: received ${width}`);
  }
  if (height !== undefined && width === undefined) {
    throw new Error(
      "kamski images: transform height requires a width: declare width and height together to crop to an aspect ratio",
    );
  }
  if (!Number.isInteger(quality) || quality < 1 || quality > 100) {
    throw new Error(
      `kamski images: transform quality must be an integer between 1 and 100: received ${quality}`,
    );
  }
  const active = transformer ?? defaultImageTransformer;
  let image = await active.decode(data, from);
  assertDecodedImage(image, "decoded image");
  if (width !== undefined && height !== undefined) {
    image = cropImage(image, { height, position, width });
  }
  if (width !== undefined && width < image.width) {
    image = await active.resize(image, width);
    assertDecodedImage(image, "resized image");
  }
  return active.encode(image, to ?? from, quality);
}
