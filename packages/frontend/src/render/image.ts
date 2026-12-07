/**
 * 最適化画像のコンポーネントと、その入力である生成マニフェスト。
 *
 * 習った相手：Astro の Image（ビルド時に変種を生成し、コンポー
 * ネントが srcset を出す）。kamski では元画像を images/ に置き、
 * ビルドが幅ごとの変種と WebP 変種を dist/images/ へ生成して、
 * 寸法と変種の一覧を生成マニフェスト（.kamski/images.ts）に固定
 * する。コンポーネントはマニフェストを context 経由で受け取り
 * （island の同一性解決と同じ渡し方）、実行時にファイルを読んだり
 * 変換したりはしない。変換そのものは変換器の境界（images.ts /
 * image-codecs.ts）の向こう側である。
 */
import { type VNode, createContext, h } from "preact";
import { useContext } from "preact/hooks";

/** 画像の形式。変種のファイル形式と MIME の対応に使う。 */
export type ImageFormat = "png" | "jpeg" | "webp";

/** 変換器が扱う画素データ（RGBA、行優先）。 */
export interface DecodedImage {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/**
 * 画像変換器の契約。ビルド時の画像パイプラインはこの形だけに
 * 依存し、実装を差し替えられる。既定実装は WASM コーデック
 * （image-codecs.ts）であり、アプリは設定 images.transformer で
 * 自前の変換器（例：sharp ベース）を指せる。
 */
export interface ImageTransformer {
  decode(data: Uint8Array, format: ImageFormat): Promise<DecodedImage>;
  /** 幅を指定して縮小する。高さは縦横比から決まる。 */
  resize(image: DecodedImage, targetWidth: number): Promise<DecodedImage>;
  encode(image: DecodedImage, format: ImageFormat, quality: number): Promise<Uint8Array>;
}

/** 生成済み変種1件。src はサイト直下からの絶対パス。 */
export interface ImageVariant {
  src: string;
  width: number;
  format: ImageFormat;
}

/** 元画像1件分のマニフェスト：寸法と変種の一覧。 */
export interface ImageManifestEntry {
  width: number;
  height: number;
  variants: ImageVariant[];
}

/** キーは images/ からの相対パス（例："hero.png"、"blog/hero.png"）。 */
export type ImageManifest = Readonly<Record<string, ImageManifestEntry>>;

/**
 * 描画がマニフェストを渡すための context。サーバ描画
 * （renderPage／renderPageResolved／renderPageStream）は必ず
 * Provider を置く（画像のないアプリでは空のマニフェスト）。
 * Provider のない文脈（クライアント側の island 内など）では
 * null になり、コンポーネントは元画像への素の img に倒れる。
 */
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
  /** Images/ からの相対パス。マニフェストのキーをそのまま書く。 */
  src: string;
  alt: string;
  /** Srcset に載せる幅の絞り込み。無ければ生成済みの全変種。 */
  widths?: number[];
  sizes?: string;
  /** 既定は "lazy"。ファーストビューの主画像では "eager" を渡す。 */
  loading?: "lazy" | "eager";
  class?: string;
}

/**
 * 最適化画像を描く。マニフェストに無い src は、黙って壊れた
 * 画像を出さずエラーにする（island の未登録と同じ規則）。
 */
export function Image(props: ImageProps): VNode {
  const manifest = useContext(ImageContext);
  if (manifest === null) {
    // サーバ描画の外（クライアント側）では変種を知りようがない
    // ため、元画像そのものへの素の img に倒す。
    const attrs: Record<string, unknown> = { alt: props.alt, src: `/images/${props.src}` };
    if (props.class !== undefined) {
      attrs.class = props.class;
    }
    return h("img", attrs);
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
