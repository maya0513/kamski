import { describe, expect, it } from "vite-plus/test";
import { routeTypesSource } from "../src/build/entry-sources.ts";

describe("routeTypesSource", () => {
  it("declares route paths and per-pattern params", () => {
    const source = routeTypesSource({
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
        'declare module "@kamski-js/frontend/routes" {',
        '  export type RoutePath = "/" | "/blog/[slug]" | "/docs/[...rest]";',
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
    const source = routeTypesSource({ pages: [] });
    expect(source).toContain("export type RoutePath = never;");
  });
});

describe("routeTypesSource malformed patterns", () => {
  it("joins multiple params and treats malformed segments as literals", () => {
    const source = routeTypesSource({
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
