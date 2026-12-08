import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { products, specimens } from "../data.ts";

const CRC_TABLE: number[] = (() => {
  const table: number[] = [];
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
    }
    table.push(c);
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xff_ff_ff_ff;
  for (const byte of data) {
    crc = (CRC_TABLE[(crc ^ byte) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xff_ff_ff_ff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

export function encodePng(width: number, height: number, rgba: Uint8Array): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

export function patternPixels(width: number, height: number, accent: string): Uint8Array {
  const r = Number.parseInt(accent.slice(1, 3), 16);
  const g = Number.parseInt(accent.slice(3, 5), 16);
  const b = Number.parseInt(accent.slice(5, 7), 16);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const band = (x + y) % 96 < 48 ? 1 : 0.7;
      const frame = x < 24 || y < 24 || x >= width - 24 || y >= height - 24 ? 1.18 : 1;
      const factor = band * frame;
      data[offset] = Math.min(255, Math.round(r * factor));
      data[offset + 1] = Math.min(255, Math.round(g * factor));
      data[offset + 2] = Math.min(255, Math.round(b * factor));
      data[offset + 3] = 255;
    }
  }
  return data;
}

export function generateImages(outDir: string): string[] {
  mkdirSync(outDir, { recursive: true });
  const written: string[] = [];
  const hero = join(outDir, "hero.png");
  writeFileSync(hero, encodePng(1600, 900, patternPixels(1600, 900, "#3f7ab3")));
  written.push(hero);
  for (const specimen of specimens) {
    const path = join(outDir, specimen.image);
    writeFileSync(path, encodePng(1200, 800, patternPixels(1200, 800, specimen.accent)));
    written.push(path);
  }
  for (const product of products) {
    const path = join(outDir, product.image);
    writeFileSync(path, encodePng(900, 900, patternPixels(900, 900, product.accent)));
    written.push(path);
  }
  return written;
}
