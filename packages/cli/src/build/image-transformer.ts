import { pathToFileURL } from "node:url";
import type { ImageTransformer } from "@kamski-js/images";
import { errorMessage, isRecord } from "./shared.ts";

export function isTransformer(value: unknown): value is ImageTransformer {
  return (
    isRecord(value) &&
    typeof value.decode === "function" &&
    typeof value.encode === "function" &&
    typeof value.resize === "function"
  );
}

export async function loadImageTransformer(path: string, label: string): Promise<ImageTransformer> {
  let module: Record<string, unknown> | undefined;
  try {
    module = (await import(pathToFileURL(path).href)) as Record<string, unknown>;
  } catch (error) {
    throw new Error(`images.transformer module ${label} failed to load: ${errorMessage(error)}`, {
      cause: error,
    });
  }
  const candidate = module.transformer ?? module.default;
  if (!isTransformer(candidate)) {
    throw new TypeError(
      `images.transformer module ${label} must export a transformer (a "transformer" named export or a default export) with decode/resize/encode functions`,
    );
  }
  return candidate;
}
