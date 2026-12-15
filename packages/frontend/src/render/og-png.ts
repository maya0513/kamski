import { renderOgImageSvg, type OgImageOptions } from "./og-image.ts";

export type OgImageRenderer = (options: OgImageOptions) => Promise<Uint8Array>;

export interface ResvgModule {
  initWasm(input: unknown): Promise<void>;
  Resvg: new (
    svg: string,
    options: {
      font: {
        loadSystemFonts: boolean;
        fontBuffers: readonly Uint8Array[];
        defaultFontFamily: string;
        sansSerifFamily: string;
      };
    },
  ) => { render(): { asPng(): Uint8Array } };
}

const initialized = new WeakMap<ResvgModule, Promise<void>>();

export function createOgImageRenderer(args: {
  fonts: readonly Uint8Array[];
  resvg: ResvgModule;
  wasm: unknown;
}): OgImageRenderer {
  if (args.fonts.length === 0) {
    throw new Error(
      "kamski ogImage: at least one font file must be declared in ogImage.fonts in kamski.config.ts, because the share image renders text only with declared fonts",
    );
  }
  return async (options: OgImageOptions): Promise<Uint8Array> => {
    let ready = initialized.get(args.resvg);
    if (ready === undefined) {
      ready = args.resvg.initWasm(args.wasm);
      initialized.set(args.resvg, ready);
    }
    await ready;
    const rendered = new args.resvg.Resvg(renderOgImageSvg(options), {
      font: {
        defaultFontFamily: "sans-serif",
        fontBuffers: args.fonts,
        loadSystemFonts: false,
        sansSerifFamily: "sans-serif",
      },
    });
    return rendered.render().asPng();
  };
}

export function requireOgImageRenderer(
  renderer: OgImageRenderer | undefined,
  pathname: string,
): OgImageRenderer {
  if (renderer === undefined) {
    throw new Error(
      `kamski ogImage: page ${pathname} declares meta.ogImage, so kamski.config.ts must declare ogImage.fonts with font files covering the page text: the share image renders only with declared fonts, never with system fonts`,
    );
  }
  return renderer;
}
