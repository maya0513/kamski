import { transformImage } from "@kamski-js/images";
import { transformer } from "../lib/image-transformer.ts";

export async function makeThumbnail(
  bytes: Uint8Array,
  format: "jpeg" | "png",
  width: number,
): Promise<Uint8Array | null> {
  try {
    return await transformImage(bytes, {
      from: format,
      height: width,
      position: "center",
      to: "jpeg",
      transformer,
      width,
    });
  } catch (error) {
    if (error instanceof Error && error.message.includes("requires the optional dependency sharp")) {
      throw error;
    }
    return null;
  }
}
