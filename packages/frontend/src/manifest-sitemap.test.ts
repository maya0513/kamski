import { describe, expect, it } from "vite-plus/test";
import { v } from "@kamski-js/validation";
import {
  assertLayoutDeclaration,
  assertRouteModuleDeclarations,
  type RouteModule,
} from "./routing/manifest.ts";

const Page = (): null => null;
const idParams = v.object({ id: v.string() });
const slugParams = v.object({ slug: v.string() });

function routeModule(overrides: Partial<RouteModule> = {}): RouteModule {
  return { default: Page, ...overrides };
}

describe("sitemap and layout declarations", () => {
  it("rejects notFound declarations away from browser rendering and non-components", () => {
    expect(() => {
      assertRouteModuleDeclarations("/live", routeModule({ notFound: Page, render: "server" }));
    }).toThrow("declares notFound but does not render in the browser");
    const bad = { default: Page, notFound: "missing", render: "client" } as unknown as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/app", bad);
    }).toThrow("must declare notFound as a component function");
    assertRouteModuleDeclarations(
      "/app/[id]",
      routeModule({ notFound: Page, params: idParams, render: "client" }),
    );
  });

  it("accepts sitemap declarations in every render kind", () => {
    assertRouteModuleDeclarations("/live", routeModule({ render: "server", sitemap: true }));
    assertRouteModuleDeclarations("/app", routeModule({ render: "client", sitemap: true }));
    assertRouteModuleDeclarations("/", routeModule({ sitemap: false }));
    assertRouteModuleDeclarations(
      "/app/[id]",
      routeModule({
        params: idParams,
        render: "client",
        sitemap: ["/app/willow", "/app/cedar"],
      }),
    );
    assertRouteModuleDeclarations(
      "/guide/[slug]",
      routeModule({ params: slugParams, sitemap: [] }),
    );
  });

  it("rejects malformed sitemap declarations", () => {
    expect(() => {
      assertRouteModuleDeclarations("/app/[id]", routeModule({ render: "client", sitemap: true }));
    }).toThrow("declares sitemap: true but its pattern is dynamic");
    const bad = { default: Page, sitemap: "yes" } as unknown as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/", bad);
    }).toThrow("must declare sitemap as a boolean or an array of concrete paths");
    for (const path of ["app/willow", "/app/willow?tab=1", "/app/willow#top", "//evil.example"]) {
      expect(() => {
        assertRouteModuleDeclarations(
          "/app/[id]",
          routeModule({ render: "client", sitemap: [path] }),
        );
      }).toThrow("must declare sitemap paths as absolute paths");
    }
    expect(() => {
      assertRouteModuleDeclarations(
        "/app/[id]",
        routeModule({ render: "client", sitemap: ["/guide/intro"] }),
      );
    }).toThrow("which the page pattern does not match");
    expect(() => {
      assertRouteModuleDeclarations(
        "/app/[id]",
        routeModule({ render: "client", sitemap: ["/app/willow", "/app/willow"] }),
      );
    }).toThrow("more than once");
  });

  it("validates layout declarations", () => {
    expect(assertLayoutDeclaration("/", undefined)).toBe(false);
    expect(assertLayoutDeclaration("/", {})).toBe(true);
    expect(
      assertLayoutDeclaration("/app", { error: Page, loading: Page, notFound: undefined }),
    ).toBe(true);
    expect(() => assertLayoutDeclaration("/", "states")).toThrow(
      "layout / declaration must be an object",
    );
    expect(() => assertLayoutDeclaration("/", { spinner: Page })).toThrow(
      'layout / declaration has an unknown field "spinner"',
    );
    expect(() => assertLayoutDeclaration("/app", { loading: "soon" })).toThrow(
      "layout /app must declare loading as a component function",
    );
  });
});
