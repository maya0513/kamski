export interface ImageInfo {
  format: "jpeg" | "png";
  height: number;
  thumbnailHeight: number;
  thumbnailWidth: number;
  width: number;
}

export const THUMBNAIL_WIDTH = 320;

function withThumbnail(format: "jpeg" | "png", width: number, height: number): ImageInfo | null {
  if (width <= 0 || height <= 0) {
    return null;
  }
  const thumbnailWidth = Math.min(THUMBNAIL_WIDTH, width);
  return {
    format,
    height,
    thumbnailHeight: Math.max(1, Math.round((height * thumbnailWidth) / width)),
    thumbnailWidth,
    width,
  };
}

function pngInfo(bytes: Uint8Array): ImageInfo | null {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || signature.some((byte, index) => bytes[index] !== byte)) {
    return null;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452) {
    return null;
  }
  return withThumbnail("png", view.getUint32(16), view.getUint32(20));
}

function jpegInfo(bytes: Uint8Array): ImageInfo | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      return null;
    }
    const marker = bytes[offset + 1] as number;
    const length = ((bytes[offset + 2] as number) << 8) | (bytes[offset + 3] as number);
    if (length < 2 || offset + 2 + length > bytes.length) {
      return null;
    }
    if (marker === 0xc0 || marker === 0xc2) {
      if (length < 7) {
        return null;
      }
      const height = ((bytes[offset + 5] as number) << 8) | (bytes[offset + 6] as number);
      const width = ((bytes[offset + 7] as number) << 8) | (bytes[offset + 8] as number);
      return withThumbnail("jpeg", width, height);
    }
    offset += 2 + length;
  }
  return null;
}

export function imageInfo(bytes: Uint8Array, declaredType: string): ImageInfo | null {
  if (declaredType === "image/png") {
    return pngInfo(bytes);
  }
  if (declaredType === "image/jpeg") {
    return jpegInfo(bytes);
  }
  return null;
}

export async function readPhoto(file: {
  arrayBuffer(): Promise<ArrayBuffer>;
  type: string;
}): Promise<{ bytes: Uint8Array; info: ImageInfo } | null> {
  const bytes = new Uint8Array(await file.arrayBuffer()),
    info = imageInfo(bytes, file.type);
  return info === null ? null : { bytes, info };
}

function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function thumbnailSvg(post: {
  height: number;
  photoName: string;
  thumbnailHeight: number;
  thumbnailWidth: number;
  title: string;
  width: number;
}): string {
  const label = escapeXml(`${post.title} — ${post.photoName}`);
  const size = `${post.width}×${post.height}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${post.thumbnailWidth}" height="${post.thumbnailHeight}" viewBox="0 0 ${post.thumbnailWidth} ${post.thumbnailHeight}"><rect width="100%" height="100%" fill="#dde3ea"/><text x="12" y="28" font-family="sans-serif" font-size="14" fill="#223">${label}</text><text x="12" y="50" font-family="sans-serif" font-size="12" fill="#445">${size}</text></svg>\n`;
}
