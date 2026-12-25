import { describe, expect, it } from "vite-plus/test";
import { assertRouteModuleDeclarations, type RouteModule } from "./routing/manifest.ts";
import { resolvePageMeta, resolvePageTitle } from "./routing/page-head.ts";

function pageModule(partial: Partial<RouteModule>): RouteModule {
  return { default: () => null, ...partial };
}

describe("resolvePageTitle", () => {
  it("uses the fallback, a static title, and a title function of props", () => {
    expect(resolvePageTitle({ pattern: "/x", mod: {}, props: {}, fallback: "site" })).toBe("site");
    expect(
      resolvePageTitle({ pattern: "/x", mod: { title: "Static" }, props: {}, fallback: "site" }),
    ).toBe("Static");
    expect(
      resolvePageTitle({
        pattern: "/posts/[slug]",
        mod: { title: (props) => `Post ${String(props.slug)}` },
        props: { slug: "hello" },
        fallback: "site",
      }),
    ).toBe("Post hello");
  });

  it("rejects a title function returning a non-string", () => {
    expect(() =>
      resolvePageTitle({
        pattern: "/x",
        mod: { title: () => 42 as never },
        props: {},
        fallback: "site",
      }),
    ).toThrow("page /x title function must return a string");
  });
});

describe("resolvePageMeta", () => {
  it("uses no meta, static meta, and a meta function of props", () => {
    expect(resolvePageMeta({ pattern: "/x", mod: {}, props: {} })).toBeUndefined();
    expect(
      resolvePageMeta({ pattern: "/x", mod: { meta: { description: "d" } }, props: {} }),
    ).toEqual({ description: "d" });
    expect(
      resolvePageMeta({
        pattern: "/x",
        mod: { meta: (props) => ({ description: String(props.slug) }) },
        props: { slug: "hello" },
      }),
    ).toEqual({ description: "hello" });
    expect(
      resolvePageMeta({ pattern: "/x", mod: { meta: () => undefined }, props: {} }),
    ).toBeUndefined();
  });

  it("validates meta function results", () => {
    expect(() =>
      resolvePageMeta({
        pattern: "/x",
        mod: { meta: () => ({ og: "x" }) as never },
        props: {},
      }),
    ).toThrow('meta has an unknown field "og"');
  });
});

describe("title and meta declarations", () => {
  it("accepts function declarations and rejects other shapes", () => {
    expect(() => {
      assertRouteModuleDeclarations(
        "/x",
        pageModule({ title: () => "t", meta: () => ({ description: "d" }) }),
      );
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/x", pageModule({ title: 42 as never }));
    }).toThrow("must declare title as a string or a function of props");
    expect(() => {
      assertRouteModuleDeclarations("/x", pageModule({ meta: "nope" as never }));
    }).toThrow("meta must be an object");
  });
});

describe("structured data meta", () => {
  it("accepts structured data with a type and rejects shapes without one", () => {
    expect(
      resolvePageMeta({
        pattern: "/x",
        mod: { meta: { structuredData: { "@type": "Article", headline: "Hi" }, type: "article" } },
        props: {},
      }),
    ).toEqual({ structuredData: { "@type": "Article", headline: "Hi" }, type: "article" });
    expect(() =>
      resolvePageMeta({
        pattern: "/x",
        mod: { meta: () => ({ structuredData: { headline: "Hi" } }) },
        props: {},
      }),
    ).toThrow('meta.structuredData must be an object or array of objects each carrying a "@type"');
    expect(() =>
      resolvePageMeta({ pattern: "/x", mod: { meta: () => ({ structuredData: [] }) }, props: {} }),
    ).toThrow("meta.structuredData must not be empty");
  });
});

describe("ogImage meta", () => {
  it("accepts true and title/description objects and rejects other shapes", () => {
    expect(
      resolvePageMeta({ pattern: "/x", mod: { meta: () => ({ ogImage: true }) }, props: {} }),
    ).toEqual({ ogImage: true });
    expect(
      resolvePageMeta({
        pattern: "/x",
        mod: { meta: () => ({ ogImage: { title: "Hi" } }) },
        props: {},
      }),
    ).toEqual({ ogImage: { title: "Hi" } });
    expect(() =>
      resolvePageMeta({
        pattern: "/x",
        mod: { meta: () => ({ ogImage: false }) as never },
        props: {},
      }),
    ).toThrow("meta.ogImage must be true or an object");
    expect(() =>
      resolvePageMeta({
        pattern: "/x",
        mod: { meta: () => ({ ogImage: { title: 1 } }) as never },
        props: {},
      }),
    ).toThrow("meta.ogImage.title must be a string");
    expect(() =>
      resolvePageMeta({
        pattern: "/x",
        mod: { meta: () => ({ ogImage: { color: "red" } }) as never },
        props: {},
      }),
    ).toThrow('meta.ogImage has an unknown field "color"');
    const cyclic: Record<string, unknown> = { "@type": "Article" };
    cyclic.self = cyclic;
    expect(() =>
      resolvePageMeta({
        pattern: "/x",
        mod: { meta: () => ({ structuredData: cyclic }) },
        props: {},
      }),
    ).toThrow("must be JSON data without cycles");
    expect(
      resolvePageMeta({
        pattern: "/x",
        mod: { meta: () => ({ structuredData: { "@type": "Article" } }) },
        props: {},
      }),
    ).toEqual({ structuredData: { "@type": "Article" } });
    expect(
      resolvePageMeta({
        pattern: "/x",
        mod: { meta: () => ({ structuredData: [{ "@type": "Article" }, { "@type": "Person" }] }) },
        props: {},
      }),
    ).toEqual({ structuredData: [{ "@type": "Article" }, { "@type": "Person" }] });
  });
});

describe("all meta string fields", () => {
  it("keeps every declared string field", () => {
    expect(
      resolvePageMeta({
        pattern: "/x",
        mod: {
          meta: () => ({
            canonical: "/x",
            description: "d",
            image: "/i.png",
            imageAlt: "alt",
            robots: "noindex",
            type: "article",
          }),
        },
        props: {},
      }),
    ).toEqual({
      canonical: "/x",
      description: "d",
      image: "/i.png",
      imageAlt: "alt",
      robots: "noindex",
      type: "article",
    });
  });
});
