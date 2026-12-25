import { h } from "preact";
import { renderToString } from "preact-render-to-string";
import { describe, expect, it } from "vite-plus/test";
import { markdownRoute, parseFrontmatter, renderMarkdown } from "./render/markdown.ts";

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
      "indentation does not match the surrounding block",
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
      'duplicate key "title": keep one of the two entries (guide.md line 3)',
    );
  });

  it("rejects a key without a value and unexpected indentation", () => {
    expect(() => parseFrontmatter("---\ntitle:\n---\n")).toThrow('key "title" has no value');
    expect(() => parseFrontmatter("---\n  title: x\n---\n")).toThrow(
      "indentation does not match the surrounding block",
    );
  });

  it("rejects lines that are not key-value pairs", () => {
    expect(() => parseFrontmatter("---\njust text\n---\n")).toThrow('expected a "key: value" line');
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
    expect(() => parseFrontmatter('---\ntitle: "abc\n---\n')).toThrow(
      "the double-quoted string is not closed",
    );
    expect(() => parseFrontmatter("---\ntitle: 'abc\n---\n")).toThrow(
      "the single-quoted string is not closed",
    );
  });
});

describe("frontmatter prototype-named keys", () => {
  it("keeps constructor as an own data key", () => {
    const { data } = parseFrontmatter(
      "---\nconstructor: value\nnested:\n  constructor: inner\n---\nbody",
    );
    expect(Object.hasOwn(data, "constructor")).toBe(true);
    expect(data.constructor).toBe("value");
    expect((data.nested as Record<string, unknown>).constructor).toBe("inner");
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
      "---\ntrust: author\ntitle: Guide\nauthor: maya\nmeta:\n  description: d\n  image: /i.png\n---\n# Body\n",
      "guide.md",
    );
    expect(mod.title).toBe("Guide");
    expect(mod.meta).toEqual({ description: "d", image: "/i.png" });
    expect(mod.data).toEqual({
      author: "maya",
      trust: "author",
      meta: { description: "d", image: "/i.png" },
      title: "Guide",
    });
    expect(mod.render).toBeUndefined();
    expect(renderToString(h(mod.default, {}))).toBe("<div><h1>Body</h1>\n</div>");
  });

  it("honors render = server and leaves meta unset without frontmatter", () => {
    const mod = markdownRoute("---\ntrust: author\nrender: server\n---\n# Body\n");
    expect(mod.render).toBe("server");
    expect(mod.meta).toBeUndefined();
    expect(mod.title).toBeUndefined();
  });

  it("rejects mistyped contract fields", () => {
    expect(() => markdownRoute("# Body\n", "plain.md")).toThrow("declare trust: author");
    expect(() => markdownRoute("---\ntrust: reader\n---\n# Body\n")).toThrow(
      "trust must be author",
    );
    expect(() => markdownRoute("---\ntrust: 42\n---\n# Body\n")).toThrow("declare trust: author");
    expect(() => markdownRoute("---\ntrust: author\ntitle: 42\n---\n")).toThrow(
      "title must be a string",
    );
    expect(() => markdownRoute("---\ntrust: author\nrender: yes\n---\n")).toThrow(
      'render must be "static" or "server"',
    );
    expect(() => markdownRoute("---\ntrust: author\nmode: server\n---\n")).toThrow(
      "mode is no longer supported",
    );
    expect(() => markdownRoute("---\ntrust: author\nprerender: false\n---\n")).toThrow(
      "prerender is no longer supported",
    );
    expect(() => markdownRoute("---\ntrust: author\nmeta: hello\n---\n")).toThrow(
      new TypeError("frontmatter: meta must be an object (frontmatter)"),
    );
    expect(() => markdownRoute("---\ntrust: author\nmeta:\n  og: x\n---\n")).toThrow(
      'meta has an unknown field "og"',
    );
    expect(() => markdownRoute("---\ntrust: author\nmeta:\n  description: 3\n---\n")).toThrow(
      "meta.description must be a string",
    );
  });
});

describe("frontmatter edge cases", () => {
  it("rejects keys that do not start with a letter or carry trailing junk", () => {
    expect(() => parseFrontmatter("---\n1abc: x\n---\n")).toThrow('expected a "key: value" line');
    expect(() => parseFrontmatter("---\nabc!: x\n---\n")).toThrow('expected a "key: value" line');
  });

  it("rejects lines without a colon, naming the line", () => {
    expect(() => parseFrontmatter("---\nhello\n---\n")).toThrow(
      'expected a "key: value" line (line 2)',
    );
  });

  it("accepts one-letter keys", () => {
    expect(parseFrontmatter("---\na: 1\n---\n").data).toEqual({ a: 1 });
    expect(parseFrontmatter("---\na: null\nb: ~\n---\n").data).toEqual({
      a: null,
      b: null,
    });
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
      'duplicate key "description": keep one of the two entries (guide.md line 4)',
    );
  });

  it("reports exact line numbers for indentation errors and file-less errors", () => {
    expect(() => parseFrontmatter("---\ntitle: x\n  bad: y\n---\n", "guide.md")).toThrow(
      "indentation does not match the surrounding block",
    );
    expect(() => parseFrontmatter("---\n1abc: x\n---\n")).toThrow(
      'expected a "key: value" line (line 2)',
    );
  });

  it("names the frontmatter placeholder in route errors without a file", () => {
    expect(() => markdownRoute("---\ntrust: author\ntitle: 42\n---\n")).toThrow(
      "frontmatter: title must be a string (frontmatter)",
    );
  });
});
