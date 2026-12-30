import { describe, expect, it } from "vite-plus/test";
import { buildRouteManifest } from "./routing/manifest.ts";

describe("localized markdown routes", () => {
  const i18n = { defaultLocale: "en", locales: ["en", "ja"] };

  it("groups locale files into one route", () => {
    const manifest = buildRouteManifest(["about.ja.md", "about.en.md", "index.tsx"], i18n);
    expect(manifest.routes).toContainEqual({
      file: "about.en.md",
      kind: "page",
      markdown: true,
      markdownFiles: { en: "about.en.md", ja: "about.ja.md" },
      pattern: "/about",
    });
  });

  it("treats a plain file as the default locale beside locale files", () => {
    const manifest = buildRouteManifest(["about.md", "about.ja.md"], i18n);
    expect(manifest.routes[0]?.markdownFiles).toEqual({ en: "about.md", ja: "about.ja.md" });
    const reversed = buildRouteManifest(["about.ja.md", "about.md"], i18n);
    expect(reversed.routes[0]?.markdownFiles).toEqual({ en: "about.md", ja: "about.ja.md" });
    expect(reversed.routes[0]?.file).toBe("about.md");
  });

  it("keeps a plain markdown page shared by every locale", () => {
    const manifest = buildRouteManifest(["about.md"], i18n);
    expect(manifest.routes[0]).toEqual({
      file: "about.md",
      kind: "page",
      markdown: true,
      pattern: "/about",
    });
  });

  it("keeps locale suffixes as ordinary pages without i18n or for unknown locales", () => {
    expect(buildRouteManifest(["about.ja.md"]).routes[0]?.pattern).toBe("/about.ja");
    expect(buildRouteManifest(["about.fr.md"], i18n).routes[0]?.pattern).toBe("/about.fr");
    expect(buildRouteManifest(["notes.v2.md"], i18n).routes[0]?.pattern).toBe("/notes.v2");
  });

  it("supports localized index pages", () => {
    const manifest = buildRouteManifest(["index.ja.md", "index.en.md"], i18n);
    expect(manifest.routes[0]?.pattern).toBe("/");
    const nested = buildRouteManifest(["guide/index.ja.md"], i18n);
    expect(nested.routes[0]?.pattern).toBe("/guide");
  });

  it("rejects a plain file beside the default locale file", () => {
    expect(() => buildRouteManifest(["about.md", "about.en.md"], i18n)).toThrow(
      "duplicate route pattern /about",
    );
    expect(() => buildRouteManifest(["about.en.md", "about.md"], i18n)).toThrow(
      "duplicate route pattern /about",
    );
  });

  it("rejects a component page beside localized markdown", () => {
    expect(() => buildRouteManifest(["about.ja.md", "about.tsx"], i18n)).toThrow(
      "duplicate route pattern /about",
    );
  });
});

describe("mdx pages", () => {
  it("rejects mdx files in the routes directory instead of ignoring them", () => {
    for (const file of ["guide.mdx", "blog/post.mdx", "_draft.mdx", "api/notes.mdx"]) {
      expect(() => buildRouteManifest([file, "index.tsx"])).toThrow(
        `MDX pages are not supported: ${file}`,
      );
    }
    expect(() => buildRouteManifest(["guide.mdx"])).toThrow("rename it to .md");
  });
});

describe("duplicate markdown pages", () => {
  it("rejects the same plain markdown page twice", () => {
    expect(() => buildRouteManifest(["about.md", "about.md"])).toThrow(
      "duplicate route pattern /about",
    );
  });
});
