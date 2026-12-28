export type ImageFormat = "avif" | "jpeg" | "png" | "webp";

export interface DecodedImage {
  readonly data: Uint8ClampedArray;
  readonly width: number;
  readonly height: number;
}

export interface ImageTransformer {
  decode(data: Uint8Array, format: ImageFormat): Promise<DecodedImage>;
  resize(image: DecodedImage, targetWidth: number): Promise<DecodedImage>;
  encode(image: DecodedImage, format: ImageFormat, quality: number): Promise<Uint8Array>;
}
