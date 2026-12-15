import { type VNode, createContext, h } from "preact";
import { useContext } from "preact/hooks";

export type ImageFormat = "png" | "jpeg" | "webp" | "avif";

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

export const EMPTY_IMAGE_MANIFEST: ImageManifest = {};

const FORMAT_MIME: Record<ImageFormat, string> = {
  avif: "image/avif",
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
  aspectRatio?: string;
  position?: string;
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
  const groups: { format: ImageFormat; variants: ImageVariant[] }[] = [];
  for (const variant of variants) {
    const group = groups.find((candidate) => candidate.format === variant.format);
    if (group === undefined) {
      groups.push({ format: variant.format, variants: [variant] });
    } else {
      group.variants.push(variant);
    }
  }
  const fallback =
    groups.find((group) =>
      group.variants.some((variant) => variant.src === `/images/${props.src}`),
    ) ?? groups.at(-1);
  const own = fallback?.variants ?? [];
  const imgAttrs: Record<string, unknown> = {
    alt: props.alt,
    ...(props.class === undefined ? {} : { class: props.class }),
    ...(props.aspectRatio === undefined
      ? {}
      : {
          style: `aspect-ratio:${props.aspectRatio};object-fit:cover;object-position:${props.position ?? "center"}`,
        }),
    decoding: "async",
    height: entry.height,
    loading: props.loading ?? "lazy",
    src: `/images/${props.src}`,
    width: entry.width,
  };
  if (own.length > 0) {
    imgAttrs.srcset = srcsetOf(own);
  }
  if (props.sizes !== undefined) {
    imgAttrs.sizes = props.sizes;
  }
  const img = h("img", imgAttrs);
  const sources = groups.filter((group) => group !== fallback);
  if (sources.length === 0) {
    return img;
  }
  return h(
    "picture",
    null,
    ...sources.map((group) =>
      h("source", {
        ...(props.sizes === undefined ? {} : { sizes: props.sizes }),
        srcset: srcsetOf(group.variants),
        type: FORMAT_MIME[group.format],
      }),
    ),
    img,
  );
}
