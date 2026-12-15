// @vitest-environment happy-dom
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import { outcomeToResponse } from "../src/routing/page-response.ts";
import { rendered } from "./runtime-helpers.ts";
import { syncHead } from "../src/client/spa-head.ts";
import { renderOgImageSvg } from "../src/render/og-image.ts";
import { renderDocument, renderPage } from "../src/render/render.ts";
import { Image } from "../src/render/image.ts";

describe("seo and pwa head coverage", () => {
  it("syncs and clears every meta tag", () => {
    document.head.innerHTML = "";
    syncHead("Title", {
      canonical: "/posts/hello",
      description: "Desc",
      image: "/og.png",
      imageAlt: "Cover",
      robots: "noindex",
      structuredData: [{ "@context": "https://schema.org", "@type": "Article" }],
      type: "article",
    });
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
      "/posts/hello",
    );
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute("content")).toBe(
      "noindex",
    );
    expect(document.head.querySelector('script[type="application/ld+json"]')).not.toBeNull();
    syncHead("Title", {
      canonical: "https://example.com/other",
      image: "relative.png",
      structuredData: { "@type": "Person" },
    });
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(
      "https://example.com/other",
    );
    expect(document.head.querySelector('meta[property="og:image"]')).toBeNull();
    syncHead("Title", { canonical: "https://example.com/other", image: "/og.png" });
    syncHead("Plain");
    expect(document.head.querySelector('link[rel="canonical"]')).toBeNull();
    syncHead("Post", { ogImage: true }, "/posts/hello");
    expect(document.head.querySelector('meta[property="og:image"]')?.getAttribute("content")).toBe(
      "/og/posts/hello.png",
    );
    syncHead("Post", { ogImage: true });
    expect(document.head.querySelector('meta[property="og:image"]')).toBeNull();
    expect(document.head.querySelector('script[type="application/ld+json"]')).toBeNull();
    expect(document.title).toBe("Post");
  });

  it("renders pwa links, registration, and og image variants", () => {
    const html = renderDocument({
      meta: { ogImage: { description: "D", title: "T" } },
      page: renderPage(<p>x</p>),
      pathname: "/post",
      pwa: { themeColor: "#111111" },
      title: "Title",
    });
    expect(html).toContain('rel="manifest"');
    expect(html).toContain('name="theme-color" content="#111111"');
    expect(html).toContain("/kamski-sw-register.js");
    expect(html).toContain('content="/og/post.png"');
    const relative = renderDocument({
      meta: { canonical: "relative", image: "//cdn.example/og.png" },
      page: renderPage(<p>x</p>),
      title: "Title",
    });
    expect(relative).not.toContain('rel="canonical"');
    expect(relative).not.toContain("og:image");
    const absolute = renderDocument({
      meta: { canonical: "https://example.com/x", image: "https://example.com/og.png" },
      page: renderPage(<p>x</p>),
      site: "https://example.com/",
      title: "Title",
    });
    expect(absolute).toContain("https://example.com/og.png");
    const ogTrue = renderDocument({
      meta: { description: "D", ogImage: true, structuredData: { "@type": "Article" } },
      page: renderPage(<p>x</p>),
      pathname: "/",
      title: "Title",
    });
    expect(ogTrue).toContain("application/ld+json");
    const ogEmpty = renderDocument({
      meta: { ogImage: {} },
      page: renderPage(<p>x</p>),
      pathname: "/empty",
      title: "Title",
    });
    expect(ogEmpty).toContain('content="/og/empty.png"');
    expect(ogTrue).toContain('content="/og.png"');
    const rootRelative = renderDocument({
      meta: {
        canonical: "/x",
        image: "/og.png",
        structuredData: [{ "@context": "x", "@type": "Article" }],
      },
      page: renderPage(<p>x</p>),
      title: "Title",
    });
    expect(rootRelative).toContain('content="/og.png"');
  });

  it("wraps long og titles and descriptions", () => {
    const svg = renderOgImageSvg({
      description: "one two three four five six seven eight nine ten eleven twelve thirteen",
      title: "A very long title that keeps going with many more words after that point",
    });
    expect(svg).toContain("<svg");
    expect(renderOgImageSvg({ title: "" })).toContain("<svg");
    expect(
      renderOgImageSvg({
        title:
          "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen",
      }),
    ).toContain("<svg");
  });

  it("renders image aspect ratio and position", () => {
    const manifest = {
      "hero.png": {
        height: 6,
        variants: [{ format: "png" as const, src: "/images/hero.png", width: 8 }],
        width: 8,
      },
    };
    const html = renderPage(
      <Image alt="hero" aspectRatio="16 / 9" position="center 30%" src="hero.png" />,
      {
        imageManifest: manifest,
      },
    ).bodyHtml;
    expect(html).toContain("aspect-ratio:16 / 9");
    expect(html).toContain("object-position:center 30%");
    const centered = renderPage(<Image alt="hero" aspectRatio="1 / 1" src="hero.png" />, {
      imageManifest: manifest,
    }).bodyHtml;
    expect(centered).toContain("object-position:center");
  });
});

describe("pwa page response", () => {
  it("links the manifest in a rendered outcome", async () => {
    const outcome = await outcomeToResponse({
      config: resolveConfig({
        pwa: {
          backgroundColor: "#ffffff",
          icons: [{ sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
          name: "Notes",
          themeColor: "#111111",
        },
      }),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: rendered("t", "body"),
      renderer: { renderRoute: async () => rendered("nf", "nf") },
    });
    expect(await outcome?.text()).toContain('rel="manifest"');
  });
});
