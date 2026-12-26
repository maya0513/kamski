import {
  defaultImageTransformer,
  type DecodedImage,
  type ImageTransformer,
} from "@kamski-js/images";

async function resizeByBoxAverage(image: DecodedImage, targetWidth: number): Promise<DecodedImage> {
  if (!Number.isInteger(targetWidth) || targetWidth < 1) {
    throw new Error(
      `image transformer resize targetWidth must be a positive integer, got ${targetWidth}: declare variant widths as positive integers in images.widths`,
    );
  }
  const targetHeight = Math.max(1, Math.round((image.height * targetWidth) / image.width));
  const data = new Uint8ClampedArray(targetWidth * targetHeight * 4);
  for (let y = 0; y < targetHeight; y += 1) {
    const sourceY0 = Math.floor((y * image.height) / targetHeight);
    const sourceY1 = Math.max(sourceY0 + 1, Math.floor(((y + 1) * image.height) / targetHeight));
    for (let x = 0; x < targetWidth; x += 1) {
      const sourceX0 = Math.floor((x * image.width) / targetWidth);
      const sourceX1 = Math.max(sourceX0 + 1, Math.floor(((x + 1) * image.width) / targetWidth));
      const sums = [0, 0, 0, 0];
      for (let sourceY = sourceY0; sourceY < sourceY1; sourceY += 1) {
        for (let sourceX = sourceX0; sourceX < sourceX1; sourceX += 1) {
          const offset = (sourceY * image.width + sourceX) * 4;
          for (let channel = 0; channel < 4; channel += 1) {
            sums[channel] = (sums[channel] as number) + (image.data[offset + channel] as number);
          }
        }
      }
      const samples = (sourceX1 - sourceX0) * (sourceY1 - sourceY0);
      const targetOffset = (y * targetWidth + x) * 4;
      for (let channel = 0; channel < 4; channel += 1) {
        data[targetOffset + channel] = Math.round((sums[channel] as number) / samples);
      }
    }
  }
  return { data, height: targetHeight, width: targetWidth };
}

export const transformer: ImageTransformer = {
  decode: (data, format) => defaultImageTransformer.decode(data, format),
  encode: (image, format, quality) => defaultImageTransformer.encode(image, format, quality),
  resize: resizeByBoxAverage,
};
