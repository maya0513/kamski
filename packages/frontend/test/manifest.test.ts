import { describe, expect, it } from "vite-plus/test";
import {
  assertRouteModuleDeclarations,
  buildRouteManifest,
  classifyRouteFile,
  expandStaticPaths,
  layoutPatternsFor,
  type RouteModule,
  type StaticPath,
} from "../src/routing/manifest.ts";

describe("classifyRouteFile", () => {
  it("classifies pages and index files", () => {
    expect(classifyRouteFile("index.tsx")).toEqual({ kind: "page", pattern: "/" });
    expect(classifyRouteFile("about.tsx")).toEqual({ kind: "page", pattern: "/about" });
    expect(classifyRouteFile("blog/index.tsx")).toEqual({ kind: "page", pattern: "/blog" });
    expect(classifyRouteFile("blog/[slug].tsx")).toEqual({
      kind: "page",
      pattern: "/blog/[slug]",
    });
  });
  it("classifies api routes (only a top-level api/ directory)", () => {
    expect(classifyRouteFile("api/hello.ts")).toEqual({ kind: "api", pattern: "/api/hello" });
    expect(classifyRouteFile("blog/api/x.ts").kind).toBe("page");
    expect(classifyRouteFile("apiary.ts").kind).toBe("page");
  });
  it("classifies the _500 page", () => {
    expect(classifyRouteFile("_500.tsx")).toEqual({ kind: "error", pattern: "" });
  });
  it("classifies the _404 page", () => {
    expect(classifyRouteFile("_404.tsx")).toEqual({ kind: "notfound", pattern: "" });
  });
  it("classifies special files", () => {
    expect(classifyRouteFile("_app.tsx")).toEqual({ kind: "app", pattern: "" });
    expect(classifyRouteFile("_middleware.ts")).toEqual({ kind: "middleware", pattern: "" });
    expect(classifyRouteFile("blog/_layout.tsx")).toEqual({ kind: "layout", pattern: "/blog" });
    expect(classifyRouteFile("_layout.tsx")).toEqual({ kind: "layout", pattern: "/" });
  });
  it("collapses empty path segments", () => {
    expect(classifyRouteFile("blog//post.tsx")).toEqual({ kind: "page", pattern: "/blog/post" });
  });
  it("ignores non-page files and normalizes backslashes", () => {
    expect(classifyRouteFile("style.css")).toEqual({ kind: "ignored", pattern: "" });
    expect(classifyRouteFile(String.raw`blog\post.tsx`)).toEqual({
      kind: "page",
      pattern: "/blog/post",
    });
  });
});

describe("buildRouteManifest", () => {
  it("builds a sorted manifest", () => {
    const manifest = buildRouteManifest([
      "blog/[slug].tsx",
      "index.tsx",
      "about.tsx",
      "_app.tsx",
      "_middleware.ts",
      "blog/_layout.tsx",
      "_layout.tsx",
      "notes.md",
    ]);
    expect(manifest.routes.map((r) => r.pattern)).toEqual([
      "/blog/[slug]",
      "/about",
      "/notes",
      "/",
    ]);
    expect(manifest.routes.find((r) => r.pattern === "/notes")).toEqual({
      file: "notes.md",
      kind: "page",
      markdown: true,
      pattern: "/notes",
    });
    expect(manifest.appFile).toBe("_app.tsx");
    expect(manifest.middlewareFiles).toEqual(["_middleware.ts"]);
    expect(manifest.layouts).toEqual([
      { file: "_layout.tsx", pattern: "/" },
      { file: "blog/_layout.tsx", pattern: "/blog" },
    ]);
  });
  it("rejects duplicate patterns and multiple _app files", () => {
    expect(() => buildRouteManifest(["about.tsx", "about/index.tsx"])).toThrow(
      "duplicate route pattern /about",
    );
    expect(() => buildRouteManifest(["_app.tsx", "sub/_app.tsx"])).toThrow("multiple _app");
  });
  it("rejects leftover routes/api files with migration guidance", () => {
    expect(() => buildRouteManifest(["index.tsx", "api/hello.ts"])).toThrow(
      "routes/api is no longer supported: api/hello.ts",
    );
    expect(() => buildRouteManifest(["api/posts/[id].ts"])).toThrow(
      "move API routes to the endpoints directory",
    );
  });
  it("records the _500 file and rejects duplicates", () => {
    expect(buildRouteManifest(["_500.tsx", "index.tsx"]).errorFile).toBe("_500.tsx");
    expect(buildRouteManifest(["index.tsx"]).errorFile).toBeNull();
    expect(() => buildRouteManifest(["_500.tsx", "_500.ts"])).toThrow("multiple _500 files");
  });
  it("records the _404 file and rejects duplicates", () => {
    expect(buildRouteManifest(["_404.tsx", "index.tsx"]).notfoundFile).toBe("_404.tsx");
    expect(buildRouteManifest(["index.tsx"]).notfoundFile).toBeNull();
    expect(() => buildRouteManifest(["_404.tsx", "_404.ts"])).toThrow("multiple _404 files");
  });
  it("does not mistake ignored files for the _404 page", () => {
    const manifest = buildRouteManifest(["index.tsx", "_404.md", "notes.txt", "style.css"]);
    expect(manifest.notfoundFile).toBeNull();
    expect(manifest.routes).toHaveLength(1);
  });
  it("handles an empty file list", () => {
    expect(buildRouteManifest([])).toEqual({
      appFile: null,
      errorFile: null,
      layouts: [],
      middlewareFiles: [],
      notfoundFile: null,
      routes: [],
    });
  });
});

describe("expandStaticPaths", () => {
  it("expands params into concrete paths", () => {
    expect(
      expandStaticPaths("/blog/[slug]", [{ params: { slug: "a" } }, { params: { slug: "b c" } }]),
    ).toEqual([
      { path: "/blog/a", params: { slug: "a" } },
      { path: "/blog/b%20c", params: { slug: "b c" } },
    ]);
    expect(expandStaticPaths("/files/[...path]", [{ params: { path: ["x", "y z"] } }])).toEqual([
      { path: "/files/x/y%20z", params: { path: "x/y z" } },
    ]);
    expect(expandStaticPaths("/about", [{ params: {} }])).toEqual([{ path: "/about", params: {} }]);
    const proto = expandStaticPaths("/[__proto__]", [
      { params: Object.fromEntries([["__proto__", "x"]]) },
    ]);
    expect(proto[0]?.path).toBe("/x");
    expect(proto[0]?.params["__proto__"]).toBe("x");
  });
  it("rejects missing or mistyped params", () => {
    expect(() => expandStaticPaths("/blog/[slug]", [{ params: {} }])).toThrow("missing param slug");
    expect(() => expandStaticPaths("/blog/[slug]", [{ params: { slug: ["a"] } }])).toThrow(
      "must be a string",
    );
    expect(() => expandStaticPaths("/f/[...p]", [{ params: {} }])).toThrow("missing param p");
    expect(() => expandStaticPaths("/f/[...p]", [{ params: { p: "x" } }])).toThrow(
      "must be an array",
    );
  });
  it("treats segments with unbalanced brackets as static text", () => {
    expect(expandStaticPaths("/[abc", [{ params: {} }])).toEqual([{ params: {}, path: "/[abc" }]);
    expect(expandStaticPaths("/[...abc", [{ params: {} }])).toEqual([
      { params: {}, path: "/[...abc" },
    ]);
    expect(expandStaticPaths("/abc]", [{ params: {} }])).toEqual([{ params: {}, path: "/abc]" }]);
  });
  it("rejects entries that still carry props, guiding to load", () => {
    const withProps = {
      params: { slug: "a" },
      props: { draft: true },
    } as unknown as StaticPath;
    expect(() => expandStaticPaths("/blog/[slug]", [withProps])).toThrow(
      "getStaticPaths must not return props (/blog/[slug]): move data loading to the page's load function",
    );
  });
});

describe("layoutPatternsFor", () => {
  it("returns prefix layouts on segment boundaries, outermost first", () => {
    expect(layoutPatternsFor(["/blog", "/"], "/blog/post")).toEqual(["/", "/blog"]);
    expect(layoutPatternsFor(["/", "/blog"], "/blog")).toEqual(["/", "/blog"]);
    expect(layoutPatternsFor(["/a", "/a/b", "/"], "/a/b/c")).toEqual(["/", "/a", "/a/b"]);
    expect(layoutPatternsFor(["/", "/blog"], "/about")).toEqual(["/"]);
    expect(layoutPatternsFor(["/", "/blog"], "/blogroll")).toEqual(["/"]);
    expect(layoutPatternsFor(["/"], "/404")).toEqual(["/"]);
    expect(layoutPatternsFor(["/blog"], "/about")).toEqual([]);
    expect(layoutPatternsFor([], "/")).toEqual([]);
  });

  it("reuses the sorted depths for the same layout table", () => {
    const layouts = ["/blog", "/"];
    expect(layoutPatternsFor(layouts, "/blog/post")).toEqual(["/", "/blog"]);
    expect(layoutPatternsFor(layouts, "/about")).toEqual(["/"]);
    expect(layoutPatternsFor(layouts, "/blog")).toEqual(["/", "/blog"]);
  });
});

describe("classifyRouteFile markdown", () => {
  it("classifies markdown pages and ignores markdown outside pages", () => {
    expect(classifyRouteFile("guide.md")).toEqual({ kind: "page", pattern: "/guide" });
    expect(classifyRouteFile("guide.mdx")).toEqual({ kind: "ignored", pattern: "" });
    expect(classifyRouteFile("blog/post.md")).toEqual({ kind: "page", pattern: "/blog/post" });
    expect(classifyRouteFile("api/notes.md")).toEqual({ kind: "ignored", pattern: "" });
    expect(classifyRouteFile("_draft.md")).toEqual({ kind: "ignored", pattern: "" });
  });
});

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

describe("assertRouteModuleDeclarations", () => {
  it("accepts pages whose declarations are in order", () => {
    expect(() => {
      assertRouteModuleDeclarations("/", routeModule());
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/", routeModule({ load: stubLoad, render: "static" }));
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/live", routeModule({ load: stubLoad, render: "server" }));
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/live", routeModule({ render: "server" }));
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/404", routeModule({ load: stubLoad, render: "static" }));
    }).not.toThrow();
  });

  it("rejects a load function without a render declaration", () => {
    expect(() => {
      assertRouteModuleDeclarations("/live", routeModule({ load: stubLoad }));
    }).toThrow("page /live has a load function but no render declaration");
  });

  it("rejects the removed prerender export with migration guidance", () => {
    const legacy = { default: Page, prerender: false } as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/live", legacy);
    }).toThrow("declares prerender, which is no longer supported");
  });

  it("rejects a render value outside the three kinds", () => {
    const bogus = { default: Page, render: "auto" } as unknown as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/live", bogus);
    }).toThrow('must declare render as "static", "server", or "client"');
  });

  it("accepts render-specific declarations on the matching render kind", () => {
    expect(() => {
      assertRouteModuleDeclarations(
        "/blog/[slug]",
        routeModule({ getStaticPaths: stubGetStaticPaths, load: stubLoad, render: "static" }),
      );
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations(
        "/live",
        routeModule({ cache: { ttlSeconds: 60 }, load: stubLoad, render: "server" }),
      );
    }).not.toThrow();
  });

  it("rejects getStaticPaths on a server-rendered page", () => {
    expect(() => {
      assertRouteModuleDeclarations(
        "/live",
        routeModule({ getStaticPaths: stubGetStaticPaths, render: "server" }),
      );
    }).toThrow('exports getStaticPaths but declares render "server"');
  });

  it("rejects cache on a static page, declared or not", () => {
    expect(() => {
      assertRouteModuleDeclarations(
        "/cached",
        routeModule({ cache: { ttlSeconds: 60 }, render: "static" }),
      );
    }).toThrow("declares cache but does not render on the server");
    expect(() => {
      assertRouteModuleDeclarations("/cached", routeModule({ cache: { ttlSeconds: 60 } }));
    }).toThrow("declares cache but does not render on the server");
  });

  it("accepts browser-rendered pages with loading and error declarations", () => {
    expect(() => {
      assertRouteModuleDeclarations(
        "/app",
        routeModule({
          error: Page,
          load: stubLoad,
          loading: Page,
          navigation: "spa",
          render: "client",
        }),
      );
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations(
        "/app",
        routeModule({ navigation: "document", render: "client" }),
      );
    }).not.toThrow();
  });
});

describe("assertRouteModuleDeclarations navigation", () => {
  it("rejects navigation values outside the three kinds", () => {
    const bogus = { default: Page, navigation: "instant" } as unknown as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/live", bogus);
    }).toThrow('must declare navigation as "document", "swap", or "spa"');
  });

  it("rejects navigation kinds that do not match the render kind", () => {
    expect(() => {
      assertRouteModuleDeclarations("/app", routeModule({ navigation: "swap", render: "client" }));
    }).toThrow('declares navigation "swap"');
    expect(() => {
      assertRouteModuleDeclarations("/live", routeModule({ navigation: "spa", render: "server" }));
    }).toThrow('declares navigation "spa" but renders on the server');
    expect(() => {
      assertRouteModuleDeclarations("/", routeModule({ navigation: "spa" }));
    }).toThrow('declares navigation "spa" but renders at build time');
  });

  it("rejects server-only declarations on browser-rendered pages", () => {
    expect(() => {
      assertRouteModuleDeclarations(
        "/app",
        routeModule({ getStaticPaths: stubGetStaticPaths, render: "client" }),
      );
    }).toThrow('exports getStaticPaths but declares render "client"');
    expect(() => {
      assertRouteModuleDeclarations(
        "/app",
        routeModule({ cache: { ttlSeconds: 60 }, render: "client" }),
      );
    }).toThrow("declares cache but does not render on the server");
    expect(() => {
      assertRouteModuleDeclarations("/app", routeModule({ render: "client", streaming: true }));
    }).toThrow("declares streaming but does not render on the server");
    expect(() => {
      assertRouteModuleDeclarations("/", routeModule({ streaming: true }));
    }).toThrow("declares streaming but does not render on the server");
  });

  it("rejects loading and error declarations away from browser rendering", () => {
    expect(() => {
      assertRouteModuleDeclarations("/live", routeModule({ loading: Page, render: "server" }));
    }).toThrow("declares loading but does not render in the browser");
    expect(() => {
      assertRouteModuleDeclarations("/", routeModule({ error: Page }));
    }).toThrow("declares error but does not render in the browser");
  });

  it("rejects loading and error declarations that are not components", () => {
    const badLoading = {
      default: Page,
      loading: "soon",
      render: "client",
    } as unknown as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/app", badLoading);
    }).toThrow("must declare loading as a component function");
    const badError = { default: Page, error: "oops", render: "client" } as unknown as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/app", badError);
    }).toThrow("must declare error as a component function");
  });

  it("rejects browser-rendered error pages", () => {
    expect(() => {
      assertRouteModuleDeclarations("/404", routeModule({ render: "client" }));
    }).toThrow('must not declare render "client"');
  });

  it("rejects the removed mode declaration with migration guidance", () => {
    const legacy = { default: Page, mode: "ssr" } as unknown as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/live", legacy);
    }).toThrow("declares mode, which is no longer supported");
  });

  it("rejects server-rendered error pages", () => {
    expect(() => {
      assertRouteModuleDeclarations("/404", routeModule({ render: "server" }));
    }).toThrow('must not declare render "server"');
    expect(() => {
      assertRouteModuleDeclarations("/500", routeModule({ render: "server" }));
    }).toThrow('must not declare render "server"');
  });
});
