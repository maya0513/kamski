import { describe, expect, it } from "vite-plus/test";
import { renderDocument, renderPage } from "../src/render/render.ts";
import { renderOgImageSvg } from "../src/render/og-image.ts";

describe("page meta head", () => {
  it("emits canonical, robots, and structured data resolved against the site", () => {
    const html = renderDocument({
      meta: {
        canonical: "/posts/hello",
        image: "/og.png",
        imageAlt: "Cover",
        robots: "noindex",
        structuredData: { "@type": "Article", headline: "Hello </script>" },
        type: "article",
      },
      page: renderPage(<p>x</p>),
      site: "https://example.com",
      title: "T",
    });
    expect(html).toContain('<link rel="canonical" href="https://example.com/posts/hello">');
    expect(html).toContain('<meta property="og:url" content="https://example.com/posts/hello">');
    expect(html).toContain('<meta property="og:image" content="https://example.com/og.png">');
    expect(html).toContain('<meta property="og:image:alt" content="Cover">');
    expect(html).toContain('<meta property="og:type" content="article">');
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain(
      String.raw`<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"Hello \u003c/script>"}</script>`,
    );
  });
  it("names the generated OG image PNG route from the declaration", () => {
    const html = renderDocument({
      meta: { description: "Desc", ogImage: true },
      page: renderPage(<p>x</p>),
      pathname: "/posts/hello",
      site: "https://example.com",
      title: "Hello World",
    });
    expect(html).toContain(
      '<meta property="og:image" content="https://example.com/og/posts/hello.png">',
    );
    expect(html).toContain(
      '<meta name="twitter:image" content="https://example.com/og/posts/hello.png">',
    );
    expect(renderOgImageSvg({ title: "A <B>", site: "https://example.com" })).toContain(
      "A &lt;B&gt;",
    );
    expect(() =>
      renderDocument({
        meta: { ogImage: true },
        page: renderPage(<p>x</p>),
        title: "Hello World",
      }),
    ).toThrow("requires the page pathname");
  });
  it("emits only og:title for an empty meta and escapes meta values", () => {
    const html = renderDocument({ meta: {}, page: renderPage(<p>x</p>), title: "T" });
    expect(html).toContain('<meta property="og:title" content="T">');
    expect(html).not.toContain("og:description");
    expect(html).not.toContain("og:image");
    const escaped = renderDocument({
      meta: { description: 'a "quoted" desc' },
      page: renderPage(<p>x</p>),
      title: "T",
    });
    expect(escaped).toContain('<meta name="description" content="a &quot;quoted&quot; desc">');
    expect(escaped).not.toContain("og:image");
  });
});
