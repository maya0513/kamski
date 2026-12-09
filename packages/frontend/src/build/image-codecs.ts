import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import type { DecodedImage, ImageFormat, ImageTransformer } from "../render/image.ts";

export function imageFormatFromPath(path: string): ImageFormat | null {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) {
    return "png";
  }
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) {
    return "jpeg";
  }
  if (lower.endsWith(".webp")) {
    return "webp";
  }
  return null;
}

interface ImageDataLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

interface Codec {
  decode(data: Uint8Array): Promise<ImageDataLike>;
  encode(data: ImageDataLike, quality: number): Promise<Uint8Array>;
}

interface WasmBindgenModule {
  init(input: Uint8Array): Promise<unknown>;
  default: unknown;
}

interface EmscriptenModule {
  init(module: WebAssembly.Module): Promise<unknown>;
  default: unknown;
}

const nodeRequire = createRequire(import.meta.url);

function missingDependency(packageName: string): Error {
  return new Error(
    `the default image transformer requires the optional dependency ${packageName}: install it, or configure images.transformer with your own transformer`,
  );
}

function resolvePackageJson(packageName: string): string {
  try {
    return nodeRequire.resolve(`${packageName}/package.json`);
  } catch {
    throw missingDependency(packageName);
  }
}

export async function readCodecWasm(
  packageName: string,
  rel: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const packageJson = resolvePackageJson(packageName);
  const bytes = await readFile(join(dirname(packageJson), rel));
  return new Uint8Array(bytes);
}

export async function importCodecModule<T>(specifier: string, packageName: string): Promise<T> {
  try {
    return (await import(specifier)) as T;
  } catch {
    throw missingDependency(packageName);
  }
}

function ensureImageData(): void {
  const global = globalThis as { ImageData?: unknown };
  if (global.ImageData !== undefined) {
    return;
  }
  global.ImageData = class ImageData {
    public readonly colorSpace = "srgb";
    public readonly data: Uint8ClampedArray;
    public readonly width: number;
    public readonly height: number;
    public constructor(data: Uint8ClampedArray, width: number, height: number) {
      if (data.length !== width * height * 4) {
        throw new RangeError("ImageData data length does not match width * height * 4");
      }
      this.data = data;
      this.width = width;
      this.height = height;
    }
  };
}

function toImageData(image: DecodedImage): ImageDataLike {
  return { data: image.data, height: image.height, width: image.width };
}

function fromImageData(image: ImageDataLike): DecodedImage {
  return { data: image.data, height: image.height, width: image.width };
}

async function loadPngCodec(): Promise<Codec> {
  const bytes = await readCodecWasm("@jsquash/png", "codec/pkg/squoosh_png_bg.wasm");
  const decodeModule = await importCodecModule<WasmBindgenModule>(
    "@jsquash/png/decode.js",
    "@jsquash/png",
  );
  const encodeModule = await importCodecModule<WasmBindgenModule>(
    "@jsquash/png/encode.js",
    "@jsquash/png",
  );
  await decodeModule.init(bytes);
  await encodeModule.init(bytes);
  const decode = decodeModule.default as Codec["decode"];
  const encode = encodeModule.default as (data: ImageDataLike) => Promise<ArrayBuffer>;
  return {
    decode,
    encode: async (data) => new Uint8Array(await encode(data)),
  };
}

async function loadJpegCodec(): Promise<Codec> {
  const decodeModule = await importCodecModule<EmscriptenModule>(
    "@jsquash/jpeg/decode.js",
    "@jsquash/jpeg",
  );
  const encodeModule = await importCodecModule<EmscriptenModule>(
    "@jsquash/jpeg/encode.js",
    "@jsquash/jpeg",
  );
  await decodeModule.init(
    await WebAssembly.compile(await readCodecWasm("@jsquash/jpeg", "codec/dec/mozjpeg_dec.wasm")),
  );
  await encodeModule.init(
    await WebAssembly.compile(await readCodecWasm("@jsquash/jpeg", "codec/enc/mozjpeg_enc.wasm")),
  );
  const decode = decodeModule.default as Codec["decode"];
  const encode = encodeModule.default as (
    data: ImageDataLike,
    options: { quality: number },
  ) => Promise<ArrayBuffer | Uint8Array>;
  return {
    decode,
    encode: async (data, quality) => new Uint8Array(await encode(data, { quality })),
  };
}

async function loadWebpCodec(): Promise<Codec> {
  const decodeModule = await importCodecModule<EmscriptenModule>(
    "@jsquash/webp/decode.js",
    "@jsquash/webp",
  );
  const encodeModule = await importCodecModule<EmscriptenModule>(
    "@jsquash/webp/encode.js",
    "@jsquash/webp",
  );
  await decodeModule.init(
    await WebAssembly.compile(await readCodecWasm("@jsquash/webp", "codec/dec/webp_dec.wasm")),
  );
  await encodeModule.init(
    await WebAssembly.compile(await readCodecWasm("@jsquash/webp", "codec/enc/webp_enc.wasm")),
  );
  const decode = decodeModule.default as Codec["decode"];
  const encode = encodeModule.default as (
    data: ImageDataLike,
    options: { quality: number },
  ) => Promise<ArrayBuffer | Uint8Array>;
  return {
    decode,
    encode: async (data, quality) => new Uint8Array(await encode(data, { quality })),
  };
}

const codecLoaders: Record<ImageFormat, () => Promise<Codec>> = {
  jpeg: loadJpegCodec,
  png: loadPngCodec,
  webp: loadWebpCodec,
};

const codecCache = new Map<ImageFormat, Promise<Codec>>();

async function loadCodec(format: ImageFormat): Promise<Codec> {
  let cached = codecCache.get(format);
  if (cached === undefined) {
    cached = codecLoaders[format]();
    codecCache.set(format, cached);
  }
  const codec = await cached;
  return codec;
}

interface ResizeModule {
  initResize(input: Uint8Array): Promise<unknown>;
  default(
    data: ImageDataLike,
    options: { width: number; height: number; method: "lanczos3" },
  ): Promise<ImageDataLike>;
}

let resizeCache: Promise<ResizeModule> | null = null;

async function loadResize(): Promise<ResizeModule> {
  resizeCache ??= (async (): Promise<ResizeModule> => {
    const bytes = await readCodecWasm("@jsquash/resize", "lib/resize/pkg/squoosh_resize_bg.wasm");
    const mod = await importCodecModule<ResizeModule>("@jsquash/resize", "@jsquash/resize");
    await mod.initResize(bytes);
    return mod;
  })();
  const resize = await resizeCache;
  return resize;
}

export const defaultImageTransformer: ImageTransformer = {
  async decode(data, format) {
    ensureImageData();
    const codec = await loadCodec(format);
    return fromImageData(await codec.decode(data));
  },
  async encode(image, format, quality) {
    ensureImageData();
    const codec = await loadCodec(format);
    return codec.encode(toImageData(image), quality);
  },
  async resize(image, targetWidth) {
    ensureImageData();
    const resize = await loadResize();
    const targetHeight = Math.max(1, Math.round((image.height * targetWidth) / image.width));
    return fromImageData(
      await resize.default(toImageData(image), {
        height: targetHeight,
        method: "lanczos3",
        width: targetWidth,
      }),
    );
  },
};
