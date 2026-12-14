import { transformImage } from "@kamski-js/frontend/images";

export async function makeThumbnail(
  bytes: Uint8Array,
  format: "jpeg" | "png",
  width: number,
): Promise<Uint8Array | null> {
  try {
    return await transformImage(bytes, { from: format, to: "jpeg", width });
  } catch {
    return null;
  }
}
