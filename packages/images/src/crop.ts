import type { DecodedImage } from "./types.ts";

export interface CropTarget {
  readonly width: number;
  readonly height: number;
  readonly position?: string | undefined;
}

const PERCENT = /^\d+(?:\.\d+)?%$/u;

function positionFractions(position: string | undefined): { x: number; y: number } {
  const center = { x: 0.5, y: 0.5 };
  if (position === undefined) {
    return center;
  }
  const tokens = position.trim().toLowerCase().split(/\s+/u);
  const percents = tokens.map((token) => PERCENT.exec(token));
  if (tokens.length === 2 && percents.every((match) => match !== null)) {
    const [xToken, yToken] = tokens;
    return {
      x: Math.min(1, Number(String(xToken).slice(0, -1)) / 100),
      y: Math.min(1, Number(String(yToken).slice(0, -1)) / 100),
    };
  }
  let { x, y } = center;
  for (const token of tokens) {
    if (token === "left") {
      x = 0;
    } else if (token === "right") {
      x = 1;
    } else if (token === "top") {
      y = 0;
    } else if (token === "bottom") {
      y = 1;
    } else if (token !== "center") {
      return center;
    }
  }
  return { x, y };
}

export function assertDecodedImage(image: DecodedImage, source: string): void {
  const { data, height, width } = image;
  const byteCount = data instanceof Uint8ClampedArray ? data.length : "no";
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    !(data instanceof Uint8ClampedArray) ||
    data.length !== width * height * 4
  ) {
    throw new Error(
      `kamski images: ${source} must carry width * height * 4 RGBA bytes: received ${width}x${height} with ${byteCount} bytes`,
    );
  }
}

export function cropImage(image: DecodedImage, target: CropTarget): DecodedImage {
  assertDecodedImage(image, "crop source image");
  const { height, position, width } = target;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error(
      `kamski images: crop target must be positive integers: received ${width}x${height}`,
    );
  }
  const targetAspect = width / height;
  const imageAspect = image.width / image.height;
  let cropWidth = image.width;
  let cropHeight = image.height;
  if (imageAspect > targetAspect) {
    cropWidth = Math.max(1, Math.round(image.height * targetAspect));
  } else if (imageAspect < targetAspect) {
    cropHeight = Math.max(1, Math.round(image.width / targetAspect));
  }
  const fractions = positionFractions(position);
  const offsetX = Math.round((image.width - cropWidth) * fractions.x);
  const offsetY = Math.round((image.height - cropHeight) * fractions.y);
  const data = new Uint8ClampedArray(cropWidth * cropHeight * 4);
  for (let row = 0; row < cropHeight; row += 1) {
    const sourceStart = ((offsetY + row) * image.width + offsetX) * 4;
    data.set(image.data.subarray(sourceStart, sourceStart + cropWidth * 4), row * cropWidth * 4);
  }
  return { data, height: cropHeight, width: cropWidth };
}
