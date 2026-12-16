import { describe, expect, it } from "vite-plus/test";
import {
  clearMarkdownRenderCache,
  localizedMarkdownRoute,
  markdownRoute,
  renderMarkdown,
} from "../src/render/markdown.ts";

describe("markdown sanitizer current behavior", () => {
  it("removes paired dangerous tags with attributes and multiline bodies", () => {
    const html = renderMarkdown('<script type="text/javascript">\nalert(1)\n</script  >\n\nkeep');
    expect(html).not.toContain("script");
    expect(html).not.toContain("alert");
    expect(html).toContain("keep");
    expect(renderMarkdown("<SCRIPT>alert(2)</SCRIPT>\n\nkeep")).not.toContain("alert");
    expect(renderMarkdown("<style>.x { color: red; }</style>\n\nkeep")).not.toContain("color");
  });

  it("removes unpaired dangerous tags", () => {
    const html = renderMarkdown('<input value="x">\n\nkeep');
    expect(html).not.toContain("input");
    expect(html).toContain("keep");
    expect(renderMarkdown("<button>hi</button>\n\nkeep")).not.toContain("<button>");
  });

  it("removes event handler attributes in every quoting form", () => {
    for (const source of [
      '<p onclick="go()">hi</p>',
      "<p onclick='go()'>hi</p>",
      "<p onclick=go()>hi</p>",
      '<p onclick  =  "go()">hi</p>',
      '<p onmouseover="go()">hi</p>',
    ]) {
      const html = renderMarkdown(`${source}\n\nkeep`);
      expect(html).not.toContain("onclick");
      expect(html).not.toContain("onmouseover");
      expect(html).not.toContain("go()");
      expect(html).toContain("hi");
    }
  });

  it("removes unsafe url attributes in every quoting form", () => {
    for (const source of [
      '<a href="javascript:alert(1)">x</a>',
      "<a href='javascript:alert(1)'>x</a>",
      '<a href="  javascript:alert(1)">x</a>',
      "<a href='  javascript:alert(1)'>x</a>",
      '<a href  =  "javascript:alert(1)">x</a>',
      '<img src="data:text/html;base64,AAAA">',
      '<form action="vbscript:msgbox(1)"></form>',
    ]) {
      const html = renderMarkdown(`${source}\n\nkeep`);
      expect(html).not.toContain(["java", "script:"].join(""));
      expect(html).not.toContain("data:text");
      expect(html).not.toContain("vbscript:");
      expect(html).toContain("keep");
    }
  });

  it("returns the cached html on a second render", () => {
    clearMarkdownRenderCache();
    expect(renderMarkdown("# Title")).toBe(renderMarkdown("# Title"));
    expect(renderMarkdown("# Title")).toContain("Title");
  });
});

describe("markdown route declarations", () => {
  it("accepts static render and document navigation", () => {
    const mod = markdownRoute(
      "---\ntrust: author\nrender: static\nnavigation: document\n---\n# Hi",
      "a.md",
    );
    expect(mod.render).toBe("static");
    expect(mod.navigation).toBe("document");
  });

  it("names exact frontmatter type errors", () => {
    expect(() => markdownRoute("---\ntrust: author\nrender: 42\n---\n# Hi", "a.md")).toThrow(
      new TypeError('frontmatter: render must be "static" or "server" (a.md)'),
    );
    expect(() => markdownRoute("---\ntrust: author\nnavigation: 42\n---\n# Hi", "a.md")).toThrow(
      new TypeError(
        'frontmatter: navigation must be "document" or "swap" for a markdown page (a.md)',
      ),
    );
  });

  it("treats an undeclared render as static across locales", () => {
    const mod = localizedMarkdownRoute(
      [
        { file: "en.md", locale: "en", source: "---\ntrust: author\n---\n# Hi" },
        { file: "ja.md", locale: "ja", source: "---\ntrust: author\nrender: static\n---\n# Hi" },
      ],
      { defaultLocale: "en", missingContent: "notFound" },
    );
    expect(mod.render).toBe("static");
    expect(mod).not.toHaveProperty("navigation");
  });

  it("lists locale files exactly in mismatch errors", () => {
    expect(() =>
      localizedMarkdownRoute(
        [
          { file: "en.md", locale: "en", source: "---\ntrust: author\nrender: server\n---\n# Hi" },
          { file: "ja.md", locale: "ja", source: "---\ntrust: author\n---\n# Hi" },
        ],
        { defaultLocale: "en", missingContent: "notFound" },
      ),
    ).toThrow(
      "localized markdown page en.md, ja.md declares different render values per locale: declare the same render in every locale file",
    );
    expect(() =>
      localizedMarkdownRoute(
        [
          {
            file: "en.md",
            locale: "en",
            source: "---\ntrust: author\nnavigation: swap\n---\n# Hi",
          },
          { file: "ja.md", locale: "ja", source: "---\ntrust: author\n---\n# Hi" },
        ],
        { defaultLocale: "en", missingContent: "notFound" },
      ),
    ).toThrow(
      "localized markdown page en.md, ja.md declares different navigation values per locale: declare the same navigation in every locale file",
    );
  });
});
