import { describe, expect, it } from "vite-plus/test";
import {
  assertRouteModuleDeclarations,
  routeModule as typedRouteModule,
  type RouteModule,
} from "../src/routing/manifest.ts";

const Page = (): null => null;

const stubLoad = async (): Promise<Record<string, never>> => {
  await Promise.resolve();
  return {};
};

const stubGetStaticPaths = async (): Promise<{ params: Record<string, string> }[]> => {
  await Promise.resolve();
  return [];
};

function routeModule(overrides: Partial<RouteModule> = {}): RouteModule {
  return { default: Page, ...overrides };
}

const bogusModule = (overrides: Record<string, unknown>): RouteModule => ({
  default: Page,
  ...overrides,
});

describe("assertRouteModuleDeclarations declaration kinds", () => {
  it("rejects a default export that is not a component function", () => {
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ default: 42 }));
    }).toThrow("page / must default-export a component function");
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ default: undefined }));
    }).toThrow("page / must default-export a component function");
  });

  it("rejects load and getStaticPaths exports that are not functions", () => {
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ load: "x", render: "static" }));
    }).toThrow("page / must export load as a function");
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ getStaticPaths: {}, render: "static" }));
    }).toThrow("page / must export getStaticPaths as a function");
  });

  it("rejects streaming and title declarations of the wrong kind", () => {
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ streaming: "yes" }));
    }).toThrow("page / must declare streaming as a boolean");
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ title: 3 }));
    }).toThrow("page / must declare title as a string");
  });

  it("rejects meta declarations that are not an object with string fields", () => {
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ meta: "x" }));
    }).toThrow("page /: meta must be an object");
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ meta: [] }));
    }).toThrow("page /: meta must be an object");
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ meta: null }));
    }).toThrow("page /: meta must be an object");
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ meta: { description: 1 } }));
    }).toThrow("page /: meta.description must be a string");
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ meta: { image: 2 } }));
    }).toThrow(new TypeError("page /: meta.image must be a string"));
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ meta: { og: "x" } }));
    }).toThrow(
      new TypeError(
        'page /: unknown meta field "og": known meta fields are description, image, imageAlt, type, canonical, robots, structuredData, ogImage',
      ),
    );
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ load: "x", render: "static" }));
    }).toThrow(TypeError);
  });

  it("rejects data and cache declarations that are not objects", () => {
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ data: [] }));
    }).toThrow("page / must declare data as an object");
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ data: "x" }));
    }).toThrow("page / must declare data as an object");
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ cache: "x", render: "server" }));
    }).toThrow("page / must declare cache as an object");
  });

  it("accepts declarations of every supported kind", () => {
    expect(() => {
      assertRouteModuleDeclarations(
        "/live",
        routeModule({
          cache: { ttlSeconds: 60 },
          data: { a: 1 },
          load: stubLoad,
          meta: { description: "d", image: "i" },
          render: "server",
          streaming: true,
          title: "t",
        }),
      );
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations(
        "/live",
        bogusModule({ meta: { description: undefined, image: undefined } }),
      );
    }).not.toThrow();
  });
});

describe("routeModule", () => {
  it("carries the declared members into the route module", () => {
    const mod = typedRouteModule({
      default: Page,
      page: {
        getStaticPaths: stubGetStaticPaths,
        load: stubLoad,
        render: "static",
        title: "hello",
      },
    });
    expect(mod.default).toBe(Page);
    expect(mod.load).toBe(stubLoad);
    expect(mod.getStaticPaths).toBe(stubGetStaticPaths);
    expect(mod.render).toBe("static");
    expect(mod.title).toBe("hello");
    expect(() => {
      assertRouteModuleDeclarations("/blog/[slug]", mod);
    }).not.toThrow();
  });

  it("carries notFound and sitemap declarations", () => {
    const mod = typedRouteModule({
      default: Page,
      page: { notFound: Page, render: "client", sitemap: ["/app/willow"] },
    });
    expect(mod.notFound).toBe(Page);
    expect(mod.sitemap).toEqual(["/app/willow"]);
    const legacy = typedRouteModule as unknown as (input: Record<string, unknown>) => RouteModule;
    expect(() => legacy({ default: Page, notFound: Page })).toThrow(
      "page module exports notFound beside the component",
    );
    expect(() => legacy({ default: Page, sitemap: true })).toThrow(
      "page module exports sitemap beside the component",
    );
  });

  it("rejects page behavior exported beside the component", () => {
    const legacy = typedRouteModule as unknown as (input: Record<string, unknown>) => RouteModule;
    expect(() => legacy({ default: Page, render: "server" })).toThrow(
      "page module exports render beside the component",
    );
    expect(() => legacy({ default: Page, load: stubLoad })).toThrow(
      "export const page = definePage",
    );
    expect(() => legacy({ default: Page, page: "server" })).toThrow(
      "page declaration must be an object",
    );
    expect(() => legacy({ default: Page, page: { mode: "ssr" } })).toThrow(
      'page declaration field "mode" is no longer supported',
    );
    expect(() => legacy({ default: Page, page: { prerender: true } })).toThrow(
      'page declaration has an unknown field "prerender"',
    );
    expect(typedRouteModule({ default: Page }).default).toBe(Page);
    expect(() => legacy({ default: 42 })).toThrow("page declaration must be an object");
  });
});

describe("assertRouteModuleDeclarations navigation migration", () => {
  it("guides the former client navigation value to swap", () => {
    expect(() => {
      assertRouteModuleDeclarations("/live", bogusModule({ navigation: "client" }));
    }).toThrow(
      'page /live declares navigation "client", which is no longer supported: declare navigation "swap" instead',
    );
  });
});
