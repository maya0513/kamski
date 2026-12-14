import { type VNode, createContext, h } from "preact";
import { useContext } from "preact/hooks";

export type ImageFormat = "png" | "jpeg" | "webp";

export interface DecodedImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface ImageTransformer {
  decode(data: Uint8Array, format: ImageFormat): Promise<DecodedImage>;
  resize(image: DecodedImage, targetWidth: number): Promise<DecodedImage>;
  encode(image: DecodedImage, format: ImageFormat, quality: number): Promise<Uint8Array>;
}

export interface ImageVariant {
  src: string;
  width: number;
  format: ImageFormat;
}

export interface ImageManifestEntry {
  width: number;
  height: number;
  variants: ImageVariant[];
}

export type ImageManifest = Readonly<Record<string, ImageManifestEntry>>;

export const ImageContext = createContext<ImageManifest | null>(null);

const FORMAT_MIME: Record<ImageFormat, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

function srcsetOf(variants: readonly ImageVariant[]): string {
  return variants.map((variant) => `${variant.src} ${variant.width}w`).join(", ");
}

export interface ImageProps {
  src: string;
  alt: string;
  widths?: number[];
  sizes?: string;
  loading?: "lazy" | "eager";
  class?: string;
}

export function Image(props: ImageProps): VNode {
  const manifest = useContext(ImageContext);
  if (manifest === null) {
    throw new Error(
      `image ${props.src} rendered without the generated image manifest: the framework loader supplies the manifest to browser-rendered pages and islands, and server rendering supplies it through renderPage`,
    );
  }
  const entry = manifest[props.src];
  if (entry === undefined) {
    throw new Error(
      `image is not in the generated manifest: ${props.src} (place the source under the images directory)`,
    );
  }
  const { widths } = props;
  const selected =
    widths === undefined
      ? entry.variants
      : entry.variants.filter((variant) => widths.includes(variant.width));
  const variants = selected.length > 0 ? selected : entry.variants;
  const webp = variants.filter((variant) => variant.format === "webp"),
    own = variants.filter((variant) => variant.format !== "webp");
  const imgAttrs: Record<string, unknown> = {
    alt: props.alt,
    ...(props.class === undefined ? {} : { class: props.class }),
    decoding: "async",
    height: entry.height,
    loading: props.loading ?? "lazy",
    src: `/images/${props.src}`,
    width: entry.width,
  };
  if (own.length > 0) {
    imgAttrs.srcset = srcsetOf(own);
  } else if (webp.length > 0) {
    imgAttrs.srcset = srcsetOf(webp);
  }
  if (props.sizes !== undefined) {
    imgAttrs.sizes = props.sizes;
  }
  const img = h("img", imgAttrs);
  if (webp.length === 0 || own.length === 0) {
    return img;
  }
  return h(
    "picture",
    null,
    h("source", {
      ...(props.sizes === undefined ? {} : { sizes: props.sizes }),
      srcset: srcsetOf(webp),
      type: FORMAT_MIME.webp,
    }),
    img,
  );
}
