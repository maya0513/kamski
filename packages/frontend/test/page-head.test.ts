import { describe, expect, it } from "vite-plus/test";
import { assertRouteModuleDeclarations, type RouteModule } from "../src/routing/manifest.ts";
import { resolvePageMeta, resolvePageTitle } from "../src/routing/page-head.ts";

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
    ).toThrow('unknown meta field "og"');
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
