import { describe, expect, it } from "vite-plus/test";
import { serverEntrySource } from "./build/server-entry.ts";
import { serverEntryArgs, serverEntryWith } from "./server-entry.test-helpers.ts";

const serverFileEntryArgs = serverEntryArgs({
  endpointsFiles: ["health.ts"],
  pages: [{ pattern: "/", file: "index.tsx" }],
  serverFile: "/app/kamski.server.ts",
});

function entryWith(
  pages: { pattern: string; file: string; markdown?: boolean }[],
  overrides: Parameters<typeof serverEntryWith>[0] = {},
): string {
  return serverEntryWith({
    feedsAbsDir: "/app/feeds",
    feedsFiles: [],
    imagesManifestFile: "/app/.kamski/images.ts",
    pages,
    ...overrides,
  });
}

describe("serverEntrySource site wiring", () => {
  it("passes the resolved site to createCtx through the platform", () => {
    const source = serverEntryWith({
      pages: [{ pattern: "/", file: "index.tsx" }],
      serverFile: "/app/kamski.server.ts",
      site: "https://example.com",
      siteOverrideEnv: "SITE_URL",
    });
    expect(source).toContain("  resolveSite,");
    expect(source).toContain(
      'const siteDeclaration = { site: "https://example.com", siteOverrideEnv: "SITE_URL" };',
    );
    expect(source).toContain("site: resolveSite(siteDeclaration, source.env),");
  });

  it("declares an empty site declaration when no site is configured", () => {
    const withServer = serverEntrySource(serverFileEntryArgs);
    expect(withServer).toContain("const siteDeclaration = {};");
    const withoutServer = entryWith([{ pattern: "/", file: "index.tsx" }], {
      siteOverrideEnv: "SITE_URL",
    });
    expect(withoutServer).toContain('const siteDeclaration = { siteOverrideEnv: "SITE_URL" };');
    const siteOnly = entryWith([{ pattern: "/", file: "index.tsx" }], {
      site: "https://example.com",
    });
    expect(siteOnly).toContain('const siteDeclaration = { site: "https://example.com" };');
  });
});

describe("serverEntrySource island triggers", () => {
  it("exports each island trigger from its definition", () => {
    const source = entryWith([{ pattern: "/", file: "index.tsx" }], {
      islandFiles: ["Counter.tsx", "StaticNote.tsx"],
    });
    for (const expected of [
      "  triggerToString,",
      "export const islandTriggers: Record<string, string> = {",
      '  "Counter": triggerToString(isl0.definition.trigger),',
      '  "StaticNote": triggerToString(isl1.definition.trigger),',
    ]) {
      expect(source).toContain(expected);
    }
  });
});
