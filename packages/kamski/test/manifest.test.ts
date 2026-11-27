import { describe, expect, it } from "vite-plus/test";
import {
  buildRouteManifest,
  classifyRouteFile,
  executeApiRoute,
  executeApiRouteAt,
  expandStaticPaths,
  layoutPatternsFor,
} from "../src/manifest.ts";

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
      "api/hello.ts",
      "notes.md",
    ]);
    expect(manifest.routes.map((r) => r.pattern)).toEqual([
      "/api/hello",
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
      layouts: [],
      middlewareFiles: [],
      notfoundFile: null,
      routes: [],
    });
  });
});

describe("expandStaticPaths", () => {
  it("expands params into concrete paths with props", () => {
    expect(
      expandStaticPaths("/blog/[slug]", [
        { params: { slug: "a" }, props: { draft: true } },
        { params: { slug: "b c" } },
      ]),
    ).toEqual([
      { path: "/blog/a", params: { slug: "a" }, props: { draft: true } },
      { path: "/blog/b%20c", params: { slug: "b c" }, props: {} },
    ]);
    expect(expandStaticPaths("/files/[...path]", [{ params: { path: ["x", "y z"] } }])).toEqual([
      { path: "/files/x/y%20z", params: { path: "x/y z" }, props: {} },
    ]);
    expect(expandStaticPaths("/about", [{ params: {} }])).toEqual([
      { path: "/about", params: {}, props: {} },
    ]);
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
    expect(expandStaticPaths("/[abc", [{ params: {} }])).toEqual([
      { params: {}, path: "/[abc", props: {} },
    ]);
    expect(expandStaticPaths("/[...abc", [{ params: {} }])).toEqual([
      { params: {}, path: "/[...abc", props: {} },
    ]);
    expect(expandStaticPaths("/abc]", [{ params: {} }])).toEqual([
      { params: {}, path: "/abc]", props: {} },
    ]);
  });
  it("rejects the reserved params key inside props", () => {
    expect(() =>
      expandStaticPaths("/blog/[slug]", [
        { params: { slug: "a" }, props: { params: "collision" } },
      ]),
    ).toThrow("reserved key");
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

describe("executeApiRoute", () => {
  it("executes GET and reflects the body and content type", async () => {
    const result = await executeApiRoute({ GET: () => Response.json({ ok: true }) }, "/api/hello");
    expect(result.pattern).toBe("/api/hello");
    expect(result.skipped).toBe(false);
    expect(result.notes).toEqual([]);
    expect(result.endpoints).toHaveLength(1);
    expect(result.endpoints[0]?.path).toBe("/api/hello");
    expect(result.endpoints[0]?.contentType).toBe("application/json");
    expect(new TextDecoder().decode(result.endpoints[0]?.body)).toBe('{"ok":true}');
  });

  it("passes params and a request whose URL is the concrete path", async () => {
    const seen: { params?: Record<string, string>; url?: string } = {};
    const result = await executeApiRoute(
      {
        GET: (context) => {
          seen.params = context.params;
          seen.url = context.request.url;
          return new Response("x");
        },
        getStaticPaths: () => [{ params: { id: "7" } }],
      },
      "/api/posts/[id]",
    );
    expect(seen.params).toEqual({ id: "7" });
    expect(seen.url).toBe("http://localhost/api/posts/7");
    expect(result.endpoints[0]?.path).toBe("/api/posts/7");
    expect(result.endpoints[0]?.contentType).toBe("text/plain;charset=UTF-8");
  });

  it("reports a missing GET with the exported methods", async () => {
    const postOnly = await executeApiRoute({ POST: () => new Response("x") }, "/api/submit");
    expect(postOnly.endpoints).toEqual([]);
    expect(postOnly.notes).toEqual([
      "api /api/submit: no GET export; nothing was built (exported methods: POST)",
    ]);
    const empty = await executeApiRoute({}, "/api/legacy");
    expect(empty.notes).toEqual([
      "api /api/legacy: no GET export; nothing was built (exported methods: none)",
    ]);
  });

  it("reports non-GET methods as not executed in a static build", async () => {
    const result = await executeApiRoute(
      { GET: () => new Response("ok"), POST: () => new Response("x") },
      "/api/both",
    );
    expect(result.notes).toEqual(["api /api/both: POST is not executed in a static build"]);
    expect(result.endpoints).toHaveLength(1);
  });

  it("reports status and non-content-type headers as ignored", async () => {
    const result = await executeApiRoute(
      {
        GET: () =>
          new Response("made", {
            headers: { "content-type": "text/plain", "x-made": "yes" },
            status: 201,
          }),
      },
      "/api/created",
    );
    expect(result.notes).toEqual([
      "api /api/created: status 201 cannot be represented in static output and was ignored",
      "api /api/created: header x-made cannot be represented in static output and was ignored",
    ]);
    expect(result.endpoints[0]?.contentType).toBe("text/plain");
    expect(new TextDecoder().decode(result.endpoints[0]?.body)).toBe("made");
  });

  it("skips prerender = false without executing GET", async () => {
    const result = await executeApiRoute(
      { GET: () => new Response("x"), prerender: false },
      "/api/off",
    );
    expect(result).toEqual({ endpoints: [], notes: [], pattern: "/api/off", skipped: true });
  });

  it("requires getStaticPaths for dynamic patterns", async () => {
    await expect(executeApiRoute({ GET: () => new Response("x") }, "/api/[id]")).rejects.toThrow(
      "dynamic route /api/[id] must export getStaticPaths",
    );
  });

  it("rejects a GET that does not return a Response", async () => {
    await expect(
      executeApiRoute({ GET: () => "text" as unknown as Response }, "/api/bad"),
    ).rejects.toThrow("api route /api/bad (/api/bad): GET must return a Response");
    await expect(
      executeApiRoute({ GET: () => "text" as unknown as Response }, "/api/bad"),
    ).rejects.toThrow(TypeError);
  });

  it("reports every non-GET method as not executed in a static build", async () => {
    const methods = ["PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"] as const;
    const results = await Promise.all(
      methods.map(async (method) => ({
        method,
        result: await executeApiRoute(
          { [method]: () => new Response("x"), GET: () => new Response("ok") },
          "/api/multi",
        ),
      })),
    );
    for (const { method, result } of results) {
      expect(result.notes).toEqual([`api /api/multi: ${method} is not executed in a static build`]);
    }
  });

  it("lists several exported methods when GET is missing", async () => {
    const result = await executeApiRoute(
      { POST: () => new Response("x"), PUT: () => new Response("x") },
      "/api/multi",
    );
    expect(result.skipped).toBe(false);
    expect(result.endpoints).toEqual([]);
    expect(result.notes).toEqual([
      "api /api/multi: no GET export; nothing was built (exported methods: POST, PUT)",
    ]);
  });

  it("awaits an async GET before reading the response", async () => {
    const result = await executeApiRoute(
      {
        GET: async () => {
          await Promise.resolve();
          return Response.json({ async: true });
        },
      },
      "/api/async",
    );
    expect(result.endpoints).toHaveLength(1);
    expect(new TextDecoder().decode(result.endpoints[0]?.body)).toBe('{"async":true}');
  });
});

describe("executeApiRouteAt", () => {
  it("executes GET once for the concrete path, with params and the request URL", async () => {
    let seenUrl = "";
    const result = await executeApiRouteAt(
      {
        GET: ({ params, request }) => {
          seenUrl = request.url;
          return Response.json({ id: params.id });
        },
      },
      "/api/posts/[id]",
      { params: { id: "7" }, path: "/api/posts/7" },
    );
    expect(seenUrl).toBe("http://localhost/api/posts/7");
    expect(result.skipped).toBe(false);
    expect(result.notes).toEqual([]);
    expect(result.endpoints).toHaveLength(1);
    expect(result.endpoints[0]?.path).toBe("/api/posts/7");
    expect(result.endpoints[0]?.contentType).toBe("application/json");
    expect(new TextDecoder().decode(result.endpoints[0]?.body)).toBe('{"id":"7"}');
  });
  it("combines the method notes with the per-path notes", async () => {
    const result = await executeApiRouteAt(
      {
        GET: () => new Response("made", { headers: { "x-made": "1" }, status: 201 }),
        POST: () => new Response("x"),
      },
      "/api/created",
      { params: {}, path: "/api/created" },
    );
    expect(result.notes).toEqual([
      "api /api/created: POST is not executed in a static build",
      "api /api/created: status 201 cannot be represented in static output and was ignored",
      "api /api/created: header x-made cannot be represented in static output and was ignored",
    ]);
    expect(new TextDecoder().decode(result.endpoints[0]?.body)).toBe("made");
  });
  it("reports a missing GET and skips prerender = false, like the static execution", async () => {
    const noGet = await executeApiRouteAt({ POST: () => new Response("x") }, "/api/submit", {
      params: {},
      path: "/api/submit",
    });
    expect(noGet).toEqual({
      endpoints: [],
      notes: ["api /api/submit: no GET export; nothing was built (exported methods: POST)"],
      pattern: "/api/submit",
      skipped: false,
    });
    const off = await executeApiRouteAt(
      { GET: () => new Response("x"), prerender: false },
      "/api/off",
      { params: {}, path: "/api/off" },
    );
    expect(off).toEqual({ endpoints: [], notes: [], pattern: "/api/off", skipped: true });
  });
  it("rejects a GET that does not return a Response", async () => {
    await expect(
      executeApiRouteAt({ GET: () => "text" as unknown as Response }, "/api/bad", {
        params: {},
        path: "/api/bad",
      }),
    ).rejects.toThrow("api route /api/bad (/api/bad): GET must return a Response");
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
