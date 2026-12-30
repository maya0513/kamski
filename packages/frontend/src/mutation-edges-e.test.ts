import { describe, expect, it } from "vite-plus/test";
import { defineCacheTag } from "@kamski-js/core";
import { parseFrontmatter } from "./render/frontmatter.ts";
import { metaHead } from "./render/meta-head.ts";
import { expandCacheTags, normalizePageCache, redirect } from "./routing/load.ts";

describe("frontmatter edges", () => {
  it("rejects a lone opening fence and parses a closed block exactly", () => {
    expect(() => parseFrontmatter("---", "a.md")).toThrow(
      "frontmatter: frontmatter is not closed: end it with a line holding only --- (a.md line 1)",
    );
    expect(parseFrontmatter("---\ntitle: Hi\n---\nBody", "a.md")).toEqual({
      body: "Body",
      data: { title: "Hi" },
    });
  });

  it("keeps nested items across blank lines", () => {
    expect(parseFrontmatter("---\ntags:\n  - a\n   \n  - b\n---\nBody", "a.md").data).toEqual({
      tags: ["a", "b"],
    });
    expect(parseFrontmatter("---\ntags:\n  - a\n\n  - b\n---\nBody", "a.md").data).toEqual({
      tags: ["a", "b"],
    });
  });

  it("reports the exact line of an indented top-level line", () => {
    expect(() => parseFrontmatter("---\ntitle: Hi\n  bad: x\n---\nBody", "a.md")).toThrow(
      "frontmatter: indentation does not match the surrounding block: top-level keys start at the left margin (a.md line 3)",
    );
  });

  it("names exact list and scalar problems", () => {
    expect(() => parseFrontmatter("---\ntags:\n  -\n---\nBody", "a.md")).toThrow(
      'frontmatter: frontmatter list item has no value: write a scalar after "- " (a.md line 3)',
    );
    expect(parseFrontmatter("---\ntags:\n  -  spaced  \n---\nBody", "a.md").data).toEqual({
      tags: ["spaced"],
    });
    expect(() => parseFrontmatter("---\nmeta:\n  hello\n---\nBody", "a.md")).toThrow(
      'frontmatter: expected a "key: value" line (a.md line 3)',
    );
    expect(() => parseFrontmatter("---\ntitle: '\n---\nBody", "a.md")).toThrow(
      "frontmatter: the single-quoted string is not closed (a.md line 2)",
    );
  });
});

describe("meta head edges", () => {
  it("renders exact head lines for http images and a summary card without one", () => {
    expect(
      metaHead({
        meta: { image: "http://example.com/i.png" },
        site: undefined,
        title: "T",
      }),
    ).toContain('<meta property="og:image" content="http://example.com/i.png">');
    expect(metaHead({ meta: {}, site: undefined, title: "T" })).toContain(
      '<meta name="twitter:card" content="summary">',
    );
  });

  it("joins a site with trailing slashes and rejects a prefixed scheme", () => {
    expect(
      metaHead({
        meta: { canonical: "/page" },
        site: "https://example.com///",
        title: "T",
      }),
    ).toContain('<link rel="canonical" href="https://example.com/page">');
    expect(
      metaHead({
        meta: { image: "xhttps://example.com/i.png" },
        site: undefined,
        title: "T",
      }),
    ).not.toContain("og:image");
  });

  it("keeps a declared structured-data context in place and joins items directly", () => {
    const head = metaHead({
      meta: {
        structuredData: [
          { "@type": "Thing", "@context": "https://example.com/context" },
          { "@type": "Other" },
        ],
      },
      site: undefined,
      title: "T",
    });
    expect(head).toContain(
      '<script type="application/ld+json">{"@type":"Thing","@context":"https://example.com/context"}</script>\n' +
        '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Other"}</script>\n',
    );
  });
});

describe("page cache declaration edges", () => {
  it("accepts boundary sizes exactly", () => {
    const names = Array.from({ length: 32 }, (_, index) => `q${index}`);
    const normalized = normalizePageCache("/p", {
      tags: Array.from({ length: 32 }, (_, index) => defineCacheTag(`t${index}`)),
      ttlSeconds: 30 * 24 * 3600,
      varyHeaders: ["X-Custom"],
      varyQuery: [...names.slice(0, 31), "x".repeat(128)],
    });
    expect(normalized.varyHeaders).toEqual(["x-custom"]);
    expect(normalized.varyQuery).toHaveLength(32);
    expect(normalized.tags).toHaveLength(32);
    const longest = defineCacheTag("x".repeat(128));
    expect(normalizePageCache("/p", { tags: [longest], ttlSeconds: 1 }).tags).toEqual([
      "x".repeat(128),
    ]);
    expect(expandCacheTags("/[id]", ["{id}"], { id: "x".repeat(128) })).toEqual(["x".repeat(128)]);
  });

  it("keeps varyQuery names case-sensitive and allows cookie there", () => {
    expect(
      normalizePageCache("/p", { ttlSeconds: 1, varyQuery: ["Cookie", "Page"] }).varyQuery,
    ).toEqual(["Cookie", "Page"]);
  });

  it("names exact declaration problems", () => {
    expect(() =>
      normalizePageCache("/p", { ttlSeconds: 1, varyQuery: "q" as unknown as string[] }),
    ).toThrow(new TypeError("cache for /p must declare varyQuery as an array of strings"));
    expect(() =>
      normalizePageCache("/p", { ttlSeconds: 1, varyQuery: [42] as unknown as string[] }),
    ).toThrow(new TypeError("cache for /p must use non-empty string varyQuery names"));
    expect(() => normalizePageCache("/p", { ttlSeconds: 1, varyQuery: [""] })).toThrow(
      "cache for /p must use non-empty string varyQuery names",
    );
    expect(() => normalizePageCache("/p", { ttlSeconds: "1" as unknown as number })).toThrow(
      new TypeError("cache for /p must declare a positive finite ttlSeconds of at most 30 days"),
    );
    expect(() => normalizePageCache("/p", { ttlSeconds: 30 * 24 * 3600 + 1 })).toThrow(
      "cache for /p must declare a positive finite ttlSeconds of at most 30 days",
    );
    expect(() =>
      normalizePageCache("/p", { tags: [42] as unknown as never[], ttlSeconds: 1 }),
    ).toThrow(
      new TypeError("cache for /p must declare tags with defineCacheTag(), not string tags"),
    );
    expect(() => defineCacheTag("x".repeat(129))).toThrow(
      "cache tag template must be a non-empty string of at most 128 characters",
    );
  });

  it("only treats whole segments as route params in tag templates", () => {
    expect(() =>
      normalizePageCache("/x[id]", { tags: [defineCacheTag("{id}")], ttlSeconds: 1 }),
    ).toThrow("cache for /x[id] must name route params in tag placeholders: {id} names {id}");
    expect(() =>
      normalizePageCache("/[id]x", { tags: [defineCacheTag("{id}")], ttlSeconds: 1 }),
    ).toThrow("cache for /[id]x must name route params in tag placeholders: {id} names {id}");
  });
});

describe("redirect edges", () => {
  it("rejects controls and non-string inputs exactly", () => {
    const message = "redirect url must be non-empty without controls, spaces, or backslashes";
    expect(() => redirect("/a\u007Fb")).toThrow(message);
    expect(() => redirect(42 as unknown as string)).toThrow(new TypeError(message));
    expect(() => redirect("/a", "302" as unknown as number)).toThrow(
      new TypeError("redirect status must be 301, 302, 303, 307, or 308: 302"),
    );
    expect(() => redirect("/a", 300)).toThrow(
      "redirect status must be 301, 302, 303, 307, or 308: 300",
    );
  });
});
