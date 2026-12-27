import { pathToFileURL } from "node:url";
import { errorMessage } from "@kamski-js/core/internal";
import type { ImageTransformer } from "@kamski-js/images";
import { isObjectLike } from "./image-cache.ts";

export function isTransformer(value: unknown): value is ImageTransformer {
  if (
    !isObjectLike(value) ||
    !("decode" in value) ||
    !("resize" in value) ||
    !("encode" in value)
  ) {
    return false;
  }
  return (
    typeof value.decode === "function" &&
    typeof value.resize === "function" &&
    typeof value.encode === "function"
  );
}

export async function loadImageTransformer(
  transformerPath: string,
  label: string,
): Promise<ImageTransformer> {
  const imported = (await import(pathToFileURL(transformerPath).href).catch((error: unknown) => {
    throw new Error(`images.transformer module ${label} failed to load: ${errorMessage(error)}`, {
      cause: error,
    });
  })) as { default?: unknown; transformer?: unknown };
  const candidate = imported.transformer ?? imported.default;
  if (!isTransformer(candidate)) {
    throw new TypeError(
      `images.transformer module ${label} must export a transformer (a "transformer" named export or a default export) with decode/resize/encode functions`,
    );
  }
  return candidate;
}
