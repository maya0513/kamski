import { describe, expect, it } from "vite-plus/test";
import {
  assertRouteModuleDeclarations,
  buildRouteManifest,
  classifyRouteFile,
  expandStaticPaths,
  layoutPatternsFor,
  routeModule as typedRouteModule,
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
});

describe("classifyRouteFile markdown", () => {
  it("classifies markdown pages and ignores markdown outside pages", () => {
    expect(classifyRouteFile("guide.md")).toEqual({ kind: "page", pattern: "/guide" });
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

const bogusModule = (overrides: Record<string, unknown>): RouteModule => ({
  default: Page,
  ...overrides,
});

describe("assertRouteModuleDeclarations", () => {
  it("accepts pages whose declarations are in order", () => {
    expect(() => {
      assertRouteModuleDeclarations("/", routeModule());
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/", routeModule({ load: stubLoad, mode: "ssg" }));
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/live", routeModule({ load: stubLoad, mode: "ssr" }));
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/live", routeModule({ mode: "ssr" }));
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations("/404", routeModule({ load: stubLoad, mode: "ssg" }));
    }).not.toThrow();
  });

  it("rejects a load function without a mode declaration", () => {
    expect(() => {
      assertRouteModuleDeclarations("/live", routeModule({ load: stubLoad }));
    }).toThrow("page /live has a load function but no mode declaration");
  });

  it("rejects the removed prerender export with migration guidance", () => {
    const legacy = { default: Page, prerender: false } as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/live", legacy);
    }).toThrow("exports prerender, which is no longer supported");
  });

  it("rejects a mode value outside the two modes", () => {
    const bogus = { default: Page, mode: "auto" } as unknown as RouteModule;
    expect(() => {
      assertRouteModuleDeclarations("/live", bogus);
    }).toThrow('must declare mode as "ssg" or "ssr"');
  });

  it("accepts mode-specific declarations on the matching mode", () => {
    expect(() => {
      assertRouteModuleDeclarations(
        "/blog/[slug]",
        routeModule({ getStaticPaths: stubGetStaticPaths, load: stubLoad, mode: "ssg" }),
      );
    }).not.toThrow();
    expect(() => {
      assertRouteModuleDeclarations(
        "/live",
        routeModule({ cache: { ttlSeconds: 60 }, load: stubLoad, mode: "ssr" }),
      );
    }).not.toThrow();
  });

  it("rejects getStaticPaths on an ssr page", () => {
    expect(() => {
      assertRouteModuleDeclarations(
        "/live",
        routeModule({ getStaticPaths: stubGetStaticPaths, mode: "ssr" }),
      );
    }).toThrow('exports getStaticPaths but declares mode "ssr"');
  });

  it("rejects cache on an ssg page, declared or not", () => {
    expect(() => {
      assertRouteModuleDeclarations(
        "/cached",
        routeModule({ cache: { ttlSeconds: 60 }, mode: "ssg" }),
      );
    }).toThrow('declares cache but is not an "ssr" page');
    expect(() => {
      assertRouteModuleDeclarations("/cached", routeModule({ cache: { ttlSeconds: 60 } }));
    }).toThrow('declares cache but is not an "ssr" page');
  });

  it("rejects ssr error pages", () => {
    expect(() => {
      assertRouteModuleDeclarations("/404", routeModule({ mode: "ssr" }));
    }).toThrow('must not declare mode "ssr"');
    expect(() => {
      assertRouteModuleDeclarations("/500", routeModule({ mode: "ssr" }));
    }).toThrow('must not declare mode "ssr"');
  });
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
      assertRouteModuleDeclarations("/", bogusModule({ load: "x", mode: "ssg" }));
    }).toThrow("page / must export load as a function");
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ getStaticPaths: {}, mode: "ssg" }));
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
    }).toThrow(new TypeError('page /: unknown meta field "og"'));
    expect(() => {
      assertRouteModuleDeclarations("/", bogusModule({ load: "x", mode: "ssg" }));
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
      assertRouteModuleDeclarations("/", bogusModule({ cache: "x", mode: "ssr" }));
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
          mode: "ssr",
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
      getStaticPaths: stubGetStaticPaths,
      load: stubLoad,
      mode: "ssg",
      title: "hello",
    });
    expect(mod.default).toBe(Page);
    expect(mod.load).toBe(stubLoad);
    expect(mod.getStaticPaths).toBe(stubGetStaticPaths);
    expect(mod.mode).toBe("ssg");
    expect(mod.title).toBe("hello");
    expect(() => {
      assertRouteModuleDeclarations("/blog/[slug]", mod);
    }).not.toThrow();
  });
});
