import { h } from "preact";
import { render as renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vite-plus/test";
import { Image, type ImageManifest } from "../src/render/image.ts";
import { renderPage } from "../src/render/render.ts";

const manifest: ImageManifest = {
  "hero.png": {
    height: 6,
    variants: [
      { format: "webp", src: "/images/hero-4w.webp", width: 4 },
      { format: "png", src: "/images/hero-4w.png", width: 4 },
      { format: "webp", src: "/images/hero-8w.webp", width: 8 },
      { format: "png", src: "/images/hero.png", width: 8 },
    ],
    width: 8,
  },
  "photo.webp": {
    height: 10,
    variants: [{ format: "webp", src: "/images/photo.webp", width: 10 }],
    width: 10,
  },
  "plain.png": {
    height: 3,
    variants: [{ format: "png", src: "/images/plain.png", width: 3 }],
    width: 3,
  },
};

function renderImage(props: Parameters<typeof Image>[0], custom = manifest): string {
  return renderPage(h(Image, props), { imageManifest: custom }).bodyHtml;
}

describe("Image without a manifest provider", () => {
  it("raises an error naming the missing manifest", () => {
    expect(() => renderToString(h(Image, { alt: "hero", src: "hero.png" }))).toThrow(
      "image hero.png rendered without the generated image manifest",
    );
  });
});

describe("Image with a manifest", () => {
  it("renders a picture with a webp source and an img srcset", () => {
    const html = renderImage({ alt: "hero", src: "hero.png" });
    expect(html).toContain("<picture>");
    expect(html).toContain(
      '<source srcset="/images/hero-4w.webp 4w, /images/hero-8w.webp 8w" type="image/webp"/>',
    );
    expect(html).toContain('src="/images/hero.png"');
    expect(html).toContain('srcset="/images/hero-4w.png 4w, /images/hero.png 8w"');
    expect(html).toContain('width="8"');
    expect(html).toContain('height="6"');
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('decoding="async"');
    expect(html).toContain('alt="hero"');
  });

  it("passes sizes to both the source and the img, and honors eager loading and class", () => {
    const html = renderImage({
      alt: "hero",
      class: "wide",
      loading: "eager",
      sizes: "(max-width: 600px) 100vw",
      src: "hero.png",
    });
    expect(html).toContain('sizes="(max-width: 600px) 100vw"');
    expect(html).toContain('loading="eager"');
    expect(html).toContain('class="wide"');
  });

  it("puts sizes on both the source element and the img element", () => {
    const html = renderImage({
      alt: "hero",
      class: "wide",
      sizes: "(max-width: 600px) 100vw",
      src: "hero.png",
    });
    const sourceTag = /<source[^>]*>/u.exec(html)?.[0] ?? "";
    const imgTag = /<img[^>]*>/u.exec(html)?.[0] ?? "";
    expect(sourceTag).toContain('sizes="(max-width: 600px) 100vw"');
    expect(imgTag).toContain('sizes="(max-width: 600px) 100vw"');
    expect(imgTag).toContain('class="wide"');
    expect(imgTag).toContain('src="/images/hero.png"');
  });

  it("filters the srcset by the requested widths", () => {
    const html = renderImage({ alt: "hero", src: "hero.png", widths: [4] });
    expect(html).toContain('srcset="/images/hero-4w.webp 4w"');
    expect(html).toContain('srcset="/images/hero-4w.png 4w"');
    expect(html).not.toContain("8w");
  });

  it("falls back to all variants when the width filter matches nothing", () => {
    const html = renderImage({ alt: "hero", src: "hero.png", widths: [999] });
    expect(html).toContain("/images/hero-8w.webp 8w");
  });

  it("renders a bare img with a webp srcset for webp-only sources", () => {
    const html = renderImage({ alt: "photo", src: "photo.webp" });
    expect(html).not.toContain("<picture>");
    expect(html).toContain('srcset="/images/photo.webp 10w"');
    expect(html).toContain('src="/images/photo.webp"');
  });

  it("renders a bare img when there are no webp variants", () => {
    const html = renderImage({ alt: "plain", src: "plain.png" });
    expect(html).not.toContain("<picture>");
    expect(html).toContain('srcset="/images/plain.png 3w"');
  });

  it("renders a srcset-less img for an entry without variants", () => {
    const html = renderImage(
      { alt: "empty", src: "empty.png" },
      { "empty.png": { height: 2, variants: [], width: 2 } },
    );
    expect(html).toContain('src="/images/empty.png"');
    expect(html).not.toContain("srcset");
    expect(html).not.toContain("<picture>");
  });

  it("rejects a src that is not in the manifest", () => {
    expect(() => renderImage({ alt: "missing", src: "missing.png" })).toThrow(
      "image is not in the generated manifest: missing.png",
    );
  });
});

describe("Image with AVIF variants", () => {
  it("renders avif and webp sources in manifest order before the img fallback", () => {
    const html = renderImage(
      { alt: "hero", sizes: "100vw", src: "hero.png" },
      {
        "hero.png": {
          height: 6,
          variants: [
            { format: "avif", src: "/images/hero-4w.avif", width: 4 },
            { format: "webp", src: "/images/hero-4w.webp", width: 4 },
            { format: "png", src: "/images/hero-4w.png", width: 4 },
            { format: "avif", src: "/images/hero-8w.avif", width: 8 },
            { format: "webp", src: "/images/hero-8w.webp", width: 8 },
            { format: "png", src: "/images/hero.png", width: 8 },
          ],
          width: 8,
        },
      },
    );
    expect(html).toContain(
      '<source sizes="100vw" srcset="/images/hero-4w.avif 4w, /images/hero-8w.avif 8w" type="image/avif"/>',
    );
    expect(html).toContain('type="image/webp"');
    expect(html.indexOf("image/avif")).toBeLessThan(html.indexOf("image/webp"));
    expect(html).toContain('srcset="/images/hero-4w.png 4w, /images/hero.png 8w"');
  });
});
