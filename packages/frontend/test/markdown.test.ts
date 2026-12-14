import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vite-plus/test";
import {
  localizedMarkdownRoute,
  markdownRoute,
  parseFrontmatter,
  renderMarkdown,
} from "../src/render/markdown.ts";
import { isNotFoundResult, type LoadContext } from "../src/routing/load.ts";

describe("parseFrontmatter", () => {
  it("treats a source without frontmatter as all body", () => {
    const { data, body } = parseFrontmatter("# Title\n\nbody\n");
    expect(data).toEqual({});
    expect(body).toBe("# Title\n\nbody\n");
  });

  it("parses scalars and one level of nesting", () => {
    const source = [
      "---",
      "title: Hello",
      "count: 42",
      "ratio: 1.5",
      "draft: false",
      "meta:",
      "  description: a guide",
      "  image: /og.png",
      "---",
      "# Body",
      "",
    ].join("\n");
    const { data, body } = parseFrontmatter(source);
    expect(data).toEqual({
      count: 42,
      draft: false,
      meta: { description: "a guide", image: "/og.png" },
      ratio: 1.5,
      title: "Hello",
    });
    expect(body).toBe("# Body\n");
  });

  it("accepts a closing fence at the end of the source", () => {
    const { data, body } = parseFrontmatter("---\ntitle: End\n---");
    expect(data).toEqual({ title: "End" });
    expect(body).toBe("");
    expect(parseFrontmatter("---\n---")).toEqual({ body: "", data: {} });
  });

  it("parses quoted strings with escapes", () => {
    const { data } = parseFrontmatter(
      "---\ntitle: \"a \\\"quoted\\\" title\"\nsub: 'it''s'\n---\n",
    );
    expect(data).toEqual({ sub: "it's", title: 'a "quoted" title' });
  });

  it("parses true, skips blank lines, and resumes after a nested block", () => {
    const source = [
      "---",
      "published: true",
      "",
      "meta:",
      "  description: d",
      "  ",
      "title: after",
      "---",
      "body",
    ].join("\n");
    const { data, body } = parseFrontmatter(source);
    expect(data).toEqual({ meta: { description: "d" }, published: true, title: "after" });
    expect(body).toBe("body");
  });

  it("rejects a line indented deeper than the nested level", () => {
    expect(() => parseFrontmatter("---\nmeta:\n  description: d\n   extra: x\n---\n")).toThrow(
      "unexpected indentation",
    );
  });

  it("rejects duplicate keys inside a nested block", () => {
    expect(() => parseFrontmatter("---\nmeta:\n  description: a\n  description: b\n---\n")).toThrow(
      'duplicate key "description"',
    );
  });

  it("rejects an unclosed frontmatter block", () => {
    expect(() => parseFrontmatter("---\ntitle: x\n")).toThrow("not closed");
  });

  it("rejects duplicate keys, with the file and line in the message", () => {
    expect(() => parseFrontmatter("---\ntitle: a\ntitle: b\n---\n", "guide.md")).toThrow(
      'duplicate key "title" (guide.md line 3)',
    );
  });

  it("rejects a key without a value and unexpected indentation", () => {
    expect(() => parseFrontmatter("---\ntitle:\n---\n")).toThrow('key "title" has no value');
    expect(() => parseFrontmatter("---\n  title: x\n---\n")).toThrow("unexpected indentation");
  });

  it("rejects lines that are not key-value pairs", () => {
    expect(() => parseFrontmatter("---\njust text\n---\n")).toThrow('expected "key: value"');
    expect(() => parseFrontmatter("---\ntitle:x\n---\n")).toThrow('space after ":"');
  });

  it("rejects deeper nesting and list values", () => {
    expect(() => parseFrontmatter("---\nmeta:\n  sub:\n---\n")).toThrow("nest at most one level");
    expect(() => parseFrontmatter("---\ntags: [a, b]\n---\n")).toThrow("not supported");
    expect(() => parseFrontmatter("---\ndata: {a: 1}\n---\n")).toThrow("not supported");
  });

  it("parses block lists of scalars", () => {
    const source = [
      "---",
      "title: Hello",
      "tags:",
      "  - intro",
      "  - 42",
      "  - 'quoted item'",
      "",
      "  - true",
      "after: yes",
      "---",
      "body",
    ].join("\n");
    expect(parseFrontmatter(source).data).toEqual({
      after: "yes",
      tags: ["intro", 42, "quoted item", true],
      title: "Hello",
    });
  });

  it("rejects malformed block lists and empty nested blocks", () => {
    expect(() => parseFrontmatter("---\ntags:\n  - a\n  name: b\n---\n")).toThrow(
      "frontmatter lists hold one scalar per line",
    );
    expect(() => parseFrontmatter("---\ntags:\n  -\n---\n")).toThrow(
      "frontmatter list item has no value",
    );
    expect(() => parseFrontmatter("---\nmeta:\n  \ntitle: x\n---\n")).toThrow(
      'key "meta" has no value',
    );
  });

  it("rejects unterminated quoted strings", () => {
    expect(() => parseFrontmatter('---\ntitle: "abc\n---\n')).toThrow("invalid double-quoted");
    expect(() => parseFrontmatter("---\ntitle: 'abc\n---\n")).toThrow("invalid single-quoted");
  });
});

describe("renderMarkdown", () => {
  it("renders GFM through marked", () => {
    const html = renderMarkdown("# Hi\n\n| a |\n| - |\n| 1 |\n");
    expect(html).toContain("<h1>Hi</h1>");
    expect(html).toContain("<table>");
  });
});

describe("markdownRoute", () => {
  it("maps frontmatter onto the route module contract", () => {
    const mod = markdownRoute(
      "---\ntitle: Guide\nauthor: maya\nmeta:\n  description: d\n  image: /i.png\n---\n# Body\n",
      "guide.md",
    );
    expect(mod.title).toBe("Guide");
    expect(mod.meta).toEqual({ description: "d", image: "/i.png" });
    expect(mod.data).toEqual({
      author: "maya",
      meta: { description: "d", image: "/i.png" },
      title: "Guide",
    });
    expect(mod.mode).toBeUndefined();
    expect(renderToString(h(mod.default, {}))).toBe("<div><h1>Body</h1>\n</div>");
  });

  it("honors mode = ssr and leaves meta unset without frontmatter", () => {
    const mod = markdownRoute("---\nmode: ssr\n---\n# Body\n");
    expect(mod.mode).toBe("ssr");
    expect(mod.meta).toBeUndefined();
    expect(mod.title).toBeUndefined();
  });

  it("rejects mistyped contract fields", () => {
    expect(() => markdownRoute("---\ntitle: 42\n---\n")).toThrow("title must be a string");
    expect(() => markdownRoute("---\nmode: yes\n---\n")).toThrow('mode must be "ssg" or "ssr"');
    expect(() => markdownRoute("---\nprerender: false\n---\n")).toThrow(
      "prerender is no longer supported",
    );
    expect(() => markdownRoute("---\nmeta: hello\n---\n")).toThrow(
      new TypeError("frontmatter: meta must be an object (frontmatter)"),
    );
    expect(() => markdownRoute("---\nmeta:\n  og: x\n---\n")).toThrow('unknown meta field "og"');
    expect(() => markdownRoute("---\nmeta:\n  description: 3\n---\n")).toThrow(
      "meta.description must be a string",
    );
  });
});

describe("frontmatter edge cases", () => {
  it("rejects keys that do not start with a letter or carry trailing junk", () => {
    expect(() => parseFrontmatter("---\n1abc: x\n---\n")).toThrow('expected "key: value"');
    expect(() => parseFrontmatter("---\nabc!: x\n---\n")).toThrow('expected "key: value"');
  });

  it("rejects lines without a colon, naming the line", () => {
    expect(() => parseFrontmatter("---\nhello\n---\n")).toThrow(
      'expected "key: value", got "hello" (line 2)',
    );
  });

  it("accepts one-letter keys", () => {
    expect(parseFrontmatter("---\na: 1\n---\n").data).toEqual({ a: 1 });
    expect(parseFrontmatter("---\na: null\nb: ~\n---\n").data).toEqual({ a: null, b: null });
  });

  it("parses multi-digit decimals and keeps alphanumeric scalars as strings", () => {
    const { data } = parseFrontmatter("---\nprice: 1.55\ncode: a1\nver: 1a\n---\n");
    expect(data).toEqual({ code: "a1", price: 1.55, ver: "1a" });
  });

  it("parses an empty single-quoted string", () => {
    expect(parseFrontmatter("---\nempty: ''\n---\n").data).toEqual({ empty: "" });
  });

  it("tolerates trailing whitespace on entry lines", () => {
    const { data } = parseFrontmatter("---\ntitle: hi \nother: x\t\n---\n");
    expect(data).toEqual({ other: "x", title: "hi" });
  });

  it("skips whitespace-only lines, including tab-only lines inside nested blocks", () => {
    const source = "---\ntitle: x\n   \nmeta:\n  description: d\n  \t\n  image: /i.png\n---\n";
    expect(parseFrontmatter(source).data).toEqual({
      meta: { description: "d", image: "/i.png" },
      title: "x",
    });
  });

  it("reports exact line numbers for errors inside nested blocks", () => {
    const source = "---\nmeta:\n  description: a\n  description: b\n---\n";
    expect(() => parseFrontmatter(source, "guide.md")).toThrow(
      'duplicate key "description" (guide.md line 4)',
    );
  });

  it("reports exact line numbers for indentation errors and file-less errors", () => {
    expect(() => parseFrontmatter("---\ntitle: x\n  bad: y\n---\n", "guide.md")).toThrow(
      "unexpected indentation (guide.md line 3)",
    );
    expect(() => parseFrontmatter("---\n1abc: x\n---\n")).toThrow(
      'expected "key: value", got "1abc: x" (line 2)',
    );
  });

  it("names the frontmatter placeholder in route errors without a file", () => {
    expect(() => markdownRoute("---\ntitle: 42\n---\n")).toThrow(
      "frontmatter: title must be a string (frontmatter)",
    );
  });
});

describe("localizedMarkdownRoute", () => {
  const englishSource = {
    file: "about.en.md",
    locale: "en",
    source: "---\ntitle: About\nmeta:\n  description: English\n---\n# About\n",
  };
  const sources = [
    {
      file: "about.en.md",
      locale: "en",
      source: "---\ntitle: About\nmeta:\n  description: English\n---\n# About\n",
    },
    {
      file: "about.ja.md",
      locale: "ja",
      source: "---\ntitle: 概要\nmeta:\n  description: 日本語\n---\n# 概要\n",
    },
  ];

  it("renders the locale file with its title and meta", async () => {
    const mod = localizedMarkdownRoute(sources, {
      defaultLocale: "en",
      missingContent: "notFound",
    });
    expect(mod.mode).toBe("ssg");
    expect(renderToString(h(mod.default, { locale: "ja" }))).toContain("概要");
    expect(renderToString(h(mod.default, { locale: "en" }))).toContain("About");
    const title = mod.title as (props: Record<string, unknown>) => string;
    expect(title({ locale: "ja" })).toBe("概要");
    const meta = mod.meta as (props: Record<string, unknown>) => unknown;
    expect(meta({ locale: "ja" })).toEqual({ description: "日本語" });
    expect(await mod.load?.({ locale: "ja" } as LoadContext)).toEqual({});
  });

  it("answers notFound for a missing locale under the notFound policy", async () => {
    const mod = localizedMarkdownRoute([englishSource], {
      defaultLocale: "en",
      missingContent: "notFound",
    });
    const result = await mod.load?.({ locale: "ja" } as LoadContext);
    expect(isNotFoundResult(result)).toBe(true);
  });

  it("falls back to the default locale under the fallback policy", async () => {
    const mod = localizedMarkdownRoute([englishSource], {
      defaultLocale: "en",
      missingContent: "fallback",
    });
    expect(await mod.load?.({ locale: "ja" } as LoadContext)).toEqual({});
    expect(renderToString(h(mod.default, { locale: "ja" }))).toContain("About");
  });

  it("keeps ssr mode when every locale declares it", () => {
    const mod = localizedMarkdownRoute(
      [
        { file: "a.en.md", locale: "en", source: "---\nmode: ssr\n---\n# A\n" },
        { file: "a.ja.md", locale: "ja", source: "---\nmode: ssr\n---\n# A\n" },
      ],
      { defaultLocale: "en", missingContent: "notFound" },
    );
    expect(mod.mode).toBe("ssr");
  });

  it("rejects different modes per locale", () => {
    expect(() =>
      localizedMarkdownRoute(
        [
          { file: "a.en.md", locale: "en", source: "---\nmode: ssr\n---\n# A\n" },
          { file: "a.ja.md", locale: "ja", source: "# A\n" },
        ],
        { defaultLocale: "en", missingContent: "notFound" },
      ),
    ).toThrow("different modes per locale");
  });

  it("answers title and meta from the fallback and empty for a locale without them", () => {
    const mod = localizedMarkdownRoute(
      [englishSource, { file: "about.ja.md", locale: "ja", source: "# 概要\n" }],
      { defaultLocale: "en", missingContent: "notFound" },
    );
    const title = mod.title as (props: Record<string, unknown>) => string;
    expect(title({ locale: "fr" })).toBe("About");
    expect(title({})).toBe("About");
    expect(renderToString(h(mod.default, {}))).toContain("About");
    expect(title({ locale: "ja" })).toBe("");
    const meta = mod.meta as (props: Record<string, unknown>) => unknown;
    expect(meta({ locale: "fr" })).toEqual({ description: "English" });
    expect(meta({ locale: "ja" })).toBeUndefined();
  });

  it("rejects an empty locale file list", () => {
    expect(() =>
      localizedMarkdownRoute([], { defaultLocale: "en", missingContent: "notFound" }),
    ).toThrow("declares no locale files");
  });

  it("keeps title and meta unset when no locale declares them", () => {
    const mod = localizedMarkdownRoute([{ file: "a.ja.md", locale: "ja", source: "# A\n" }], {
      defaultLocale: "en",
      missingContent: "notFound",
    });
    expect(mod.title).toBeUndefined();
    expect(mod.meta).toBeUndefined();
    expect(renderToString(h(mod.default, { locale: "en" }))).toContain("A");
  });
});
