import { renderOgImageSvg, type OgImageOptions } from "./og-image.ts";

export type OgImageRenderer = (options: OgImageOptions) => Promise<Uint8Array>;

export interface ResvgModule {
  Resvg: new (
    svg: string,
    options?: { font?: { fontBuffers: Uint8Array[]; loadSystemFonts?: boolean | undefined } },
  ) => { render(): { asPng(): Uint8Array } };
  initWasm(input: unknown): Promise<void>;
}

const initialized = new WeakSet<object>();

export function createOgImageRenderer(args: {
  fonts: readonly Uint8Array[];
  resvg: ResvgModule;
  wasm: unknown;
}): OgImageRenderer {
  if (args.fonts.length === 0) {
    throw new Error(
      "ogImage rendering requires declared fonts: at least one font file must be declared in ogImage.fonts",
    );
  }
  const fonts = [...args.fonts];
  return async (options) => {
    if (!initialized.has(args.resvg)) {
      initialized.add(args.resvg);
      await args.resvg.initWasm(args.wasm);
    }
    const resvg = new args.resvg.Resvg(renderOgImageSvg(options), {
      font: { fontBuffers: fonts, loadSystemFonts: false },
    });
    return resvg.render().asPng();
  };
}

export function requireOgImageRenderer(
  renderer: OgImageRenderer | undefined,
  pathname: string,
): OgImageRenderer {
  if (renderer === undefined) {
    throw new Error(
      `page ${pathname} declares meta.ogImage, so kamski.config.ts must declare ogImage.fonts`,
    );
  }
  return renderer;
}
