import { createContext, h, type ComponentChildren } from "preact";
import { useContext } from "preact/hooks";
import { lastPart } from "../escape.ts";

export interface ImageVariant {
  format: string;
  src: string;
  width: number;
}

export interface ImageManifestEntry {
  height: number;
  variants: ImageVariant[];
  width: number;
}

export type ImageManifest = Record<string, ImageManifestEntry>;

export const ImageContext = createContext<ImageManifest | null>(null);

export interface ImageProps {
  alt: string;
  aspectRatio?: string | undefined;
  class?: string | undefined;
  loading?: "eager" | "lazy" | undefined;
  position?: string | undefined;
  sizes?: string | undefined;
  src: string;
  widths?: readonly number[] | undefined;
}

function srcset(variants: readonly ImageVariant[]): string {
  return variants.map((variant) => `${variant.src} ${variant.width}w`).join(", ");
}

export function Image(props: ImageProps): ComponentChildren {
  const manifest = useContext(ImageContext);
  if (manifest === null) {
    throw new Error(
      `image ${props.src} rendered without the generated image manifest: render through the framework so the manifest is provided`,
    );
  }
  const entry = manifest[props.src];
  if (entry === undefined) {
    throw new Error(`image is not in the generated manifest: ${props.src}`);
  }
  const filtered =
      props.widths === undefined
        ? entry.variants
        : entry.variants.filter((variant) => props.widths?.includes(variant.width) === true),
    variants = filtered.length === 0 ? entry.variants : filtered,
    sourceExtension = lastPart(props.src, ".").toLowerCase(),
    fallbackFormat = sourceExtension === "jpg" ? "jpeg" : sourceExtension,
    fallback = variants.filter((variant) => variant.format === fallbackFormat),
    modernFormats = [...new Set(variants.map((variant) => variant.format))].filter(
      (format) => format !== fallbackFormat && (format === "avif" || format === "webp"),
    ),
    imgSrc = fallback.at(-1)?.src ?? variants.at(-1)?.src ?? `/images/${props.src}`,
    style =
      props.aspectRatio === undefined && props.position === undefined
        ? undefined
        : [
            props.aspectRatio === undefined ? null : `aspect-ratio:${props.aspectRatio}`,
            `object-position:${props.position ?? "center"}`,
          ]
            .filter((part) => part !== null)
            .join(";");
  const img = h("img", {
    alt: props.alt,
    class: props.class,
    decoding: "async",
    height: entry.height,
    loading: props.loading ?? "lazy",
    sizes: props.sizes,
    src: imgSrc,
    srcset: fallback.length === 0 ? undefined : srcset(fallback),
    style,
    width: entry.width,
  });
  if (modernFormats.length === 0 || fallback.length === 0) {
    return img;
  }
  return h(
    "picture",
    null,
    modernFormats.map((format) =>
      h("source", {
        sizes: props.sizes,
        srcset: srcset(variants.filter((variant) => variant.format === format)),
        type: `image/${format}`,
      }),
    ),
    img,
  );
}
