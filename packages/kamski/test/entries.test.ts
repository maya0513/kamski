import { describe, expect, it } from "vite-plus/test";
import { routeTypesSource, serverEntrySource } from "../src/entries.ts";

function entryWith(pages: { pattern: string; file: string; markdown?: boolean }[]): string {
  return serverEntrySource({
    apiRoutes: [],
    appFile: null,
    frameworkIndex: '"/fw/index.ts"',
    islandFiles: [],
    islandsAbsDir: "/app/islands",
    layouts: [],
    notfoundFile: null,
    pages,
    root: "/app",
    routesDir: "routes",
  });
}

describe("serverEntrySource markdown pages", () => {
  it("imports markdown sources raw and synthesizes modules with markdownRoute", () => {
    const source = entryWith([
      { pattern: "/guide", file: "guide.md", markdown: true },
      { pattern: "/", file: "index.tsx" },
    ]);
    expect(source).toContain('import mdSrc0 from "/app/routes/guide.md?raw";');
    expect(source).toContain('"/guide": markdownRoute(mdSrc0, "guide.md"),');
    expect(source).toContain('import * as mod1 from "/app/routes/index.tsx";');
    expect(source).toContain('"/": mod1 as unknown as RouteModule,');
  });

  it("composes pages through composePage and passes slots and data to layouts", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }]);
    expect(source).toContain(
      "composePage(mod.default, { ...props, params }, layoutChain.length > 0)",
    );
    expect(source).toContain("{ params, slots: composed.slots, data: mod.data }");
  });
});

describe("routeTypesSource", () => {
  it("declares route paths and per-pattern params", () => {
    const source = routeTypesSource({
      apiRoutes: [{ pattern: "/api/hello" }],
      pages: [{ pattern: "/" }, { pattern: "/blog/[slug]" }, { pattern: "/docs/[...rest]" }],
    });
    expect(source).toBe(
      [
        "// kamski build が生成するルート型。手で編集しない。",
        'declare module "*.md?raw" {',
        "  const source: string;",
        "  export default source;",
        "}",
        "",
        'declare module "kamski/routes" {',
        '  export type RoutePath = "/" | "/blog/[slug]" | "/docs/[...rest]";',
        '  export type ApiPath = "/api/hello";',
        "  export interface RouteParamsMap {",
        '    "/": Record<string, never>;',
        '    "/blog/[slug]": { "slug": string };',
        '    "/docs/[...rest]": { "rest": string };',
        "  }",
        "  export type RouteParams<P extends RoutePath> = RouteParamsMap[P];",
        "}",
        "",
      ].join("\n"),
    );
  });

  it("falls back to never for empty route sets", () => {
    const source = routeTypesSource({ apiRoutes: [], pages: [] });
    expect(source).toContain("export type RoutePath = never;");
    expect(source).toContain("export type ApiPath = never;");
  });
});

describe("routeTypesSource malformed patterns", () => {
  it("joins multiple params and treats malformed segments as literals", () => {
    const source = routeTypesSource({
      apiRoutes: [],
      pages: [
        { pattern: "/a/[x]/[y]" },
        { pattern: "/[...rest" },
        { pattern: "/[abc" },
        { pattern: "/abc]" },
      ],
    });
    expect(source).toContain('"/a/[x]/[y]": { "x": string; "y": string };');
    expect(source).toContain('"/[...rest": Record<string, never>;');
    expect(source).toContain('"/[abc": Record<string, never>;');
    expect(source).toContain('"/abc]": Record<string, never>;');
  });
});
