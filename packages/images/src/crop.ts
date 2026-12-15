import type { DecodedImage } from "./types.ts";

export type CropPosition =
  | "center"
  | "top"
  | "bottom"
  | "left"
  | "right"
  | "top left"
  | "top right"
  | "bottom left"
  | "bottom right"
  | `${number}% ${number}%`;

function fractions(position: CropPosition): { x: number; y: number } {
  const percent = /^(?<x>\d+(?:\.\d+)?)% (?<y>\d+(?:\.\d+)?)%$/u.exec(position);
  if (percent?.groups !== undefined) {
    return {
      x: Math.min(100, Number(percent.groups.x)) / 100,
      y: Math.min(100, Number(percent.groups.y)) / 100,
    };
  }
  let x = 0.5;
  if (position.includes("left")) {
    x = 0;
  } else if (position.includes("right")) {
    x = 1;
  }
  let y = 0.5;
  if (position.includes("top")) {
    y = 0;
  } else if (position.includes("bottom")) {
    y = 1;
  }
  return { x, y };
}

export function cropImage(
  image: DecodedImage,
  target: { width: number; height: number; position?: CropPosition },
): DecodedImage {
  if (
    !Number.isInteger(target.width) ||
    target.width <= 0 ||
    !Number.isInteger(target.height) ||
    target.height <= 0
  ) {
    throw new RangeError(
      `crop target must be positive integers: received ${target.width}x${target.height}`,
    );
  }
  const scale = Math.min(image.width / target.width, image.height / target.height);
  const cropWidth = Math.max(1, Math.round(target.width * scale)),
    cropHeight = Math.max(1, Math.round(target.height * scale));
  const { x, y } = fractions(target.position ?? "center");
  const left = Math.round((image.width - cropWidth) * x),
    top = Math.round((image.height - cropHeight) * y);
  const data = new Uint8ClampedArray(cropWidth * cropHeight * 4);
  for (let row = 0; row < cropHeight; row += 1) {
    const from = ((top + row) * image.width + left) * 4;
    data.set(image.data.subarray(from, from + cropWidth * 4), row * cropWidth * 4);
  }
  return { data, height: cropHeight, width: cropWidth };
}
