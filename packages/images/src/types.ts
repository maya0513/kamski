export type ImageFormat = "png" | "jpeg" | "webp" | "avif";

export interface DecodedImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface ImageTransformer {
  decode(data: Uint8Array, format: ImageFormat): Promise<DecodedImage>;
  resize(image: DecodedImage, targetWidth: number): Promise<DecodedImage>;
  encode(image: DecodedImage, format: ImageFormat, quality: number): Promise<Uint8Array>;
}
