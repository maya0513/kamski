import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
  clearMarkdownRenderCache,
  markdownRenderCacheSize,
  localizedMarkdownRoute,
  markdownRoute,
  renderMarkdown,
} from "./render/markdown.ts";

describe("renderMarkdown sanitizer", () => {
  beforeEach(() => {
    clearMarkdownRenderCache();
  });

  it("removes dangerous paired tags with their content", () => {
    for (const tag of [
      "iframe",
      "object",
      "form",
      "textarea",
      "select",
      "noscript",
      "template",
      "svg",
      "math",
    ]) {
      const html = renderMarkdown(`before <${tag}>inner</${tag}> after\n`);
      expect(html).not.toContain(`<${tag}`);
      expect(html).not.toContain("inner");
      expect(html).toContain("before");
    }
  });

  it("removes an unpaired dangerous tag without leaving text", () => {
    const html = renderMarkdown('before <iframe data-x="1"> after\n');
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("Stryker");
    expect(html).toContain("after");
  });

  it("removes dangerous single tags", () => {
    for (const tag of ["link", "meta", "base", "embed", "frame", "frameset", "input"]) {
      const html = renderMarkdown(`before <${tag} data-x="1"> after\n`);
      expect(html).not.toContain(`<${tag}`);
      expect(html).not.toContain("Stryker");
      expect(html).toContain("after");
    }
  });

  it("removes event handlers with quoted values containing spaces", () => {
    expect(renderMarkdown('<a href="/x"  onclick="a b">y</a>\n')).toContain('<a href="/x">y</a>');
    expect(renderMarkdown("<a href=\"/x\" onclick='a b'>y</a>\n")).toContain('<a href="/x">y</a>');
    expect(renderMarkdown('<a href="/x" onclick="ab">y</a>\n')).toContain('<a href="/x">y</a>');
    const html = renderMarkdown('<a  onclick="go()" href="/x">y</a>\n');
    expect(html).toContain('<a href="/x">y</a>');
  });

  it("removes dangerous href schemes with spacing variants", () => {
    const scriptScheme = ["java", "script"].join("");
    for (const href of [
      `${scriptScheme}:xy`,
      "data : text/html,hello",
      "data:text/html,hello",
      "data: text/html,hello",
      "data :text/html,hello",
      "vbscript:xy",
    ]) {
      const html = renderMarkdown(`<a href="${href}">y</a>\n`);
      expect(html).toContain("<a>y</a>");
    }
    const spaced = renderMarkdown('<a  href="javascript:xy">y</a>\n');
    expect(spaced).toContain("<a>y</a>");
    const unquoted = renderMarkdown("<a href=javascript:xy>y</a>\n");
    expect(unquoted).toContain("<a>y</a>");
    for (const href of ["data : text/html,hello", "data:text/html,hello"]) {
      expect(renderMarkdown(`<a href='${href}'>y</a>\n`)).toContain("<a>y</a>");
    }
  });
});

describe("renderMarkdown cache bounds", () => {
  beforeEach(() => {
    clearMarkdownRenderCache();
  });

  it("skips caching a body whose cost exceeds the cache bound", () => {
    renderMarkdown("x".repeat(2_097_150));
    expect(markdownRenderCacheSize()).toBe(0);
  });
});

describe("markdownRoute errors and shape", () => {
  it("reports a missing trust declaration as a plain error", () => {
    let caught: unknown;
    try {
      markdownRoute("# Body\n");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught).not.toBeInstanceOf(TypeError);
  });

  it("reports a non-string title as a type error", () => {
    let caught: unknown;
    try {
      markdownRoute("---\ntrust: author\ntitle: 3\n---\n# Body\n");
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TypeError);
  });

  it("prefixes meta errors with the frontmatter location", () => {
    expect(() => markdownRoute("---\ntrust: author\nmeta:\n  bogus: x\n---\n# Body\n")).toThrow(
      'frontmatter: meta has an unknown field "bogus"',
    );
  });

  it("rejects a non-string trust value with the declaration message", () => {
    expect(() => markdownRoute("---\ntrust: 3\n---\n# Body\n")).toThrow(
      "frontmatter: declare trust: author in the frontmatter of a markdown page",
    );
  });

  it("omits navigation, prefetch, render, and title when undeclared", () => {
    const mod = markdownRoute("---\ntrust: author\n---\n# Body\n");
    expect(Object.hasOwn(mod, "navigation")).toBe(false);
    expect(Object.hasOwn(mod, "prefetch")).toBe(false);
    expect(Object.hasOwn(mod, "render")).toBe(false);
    expect(Object.hasOwn(mod, "title")).toBe(false);
  });

  it("falls back to the default locale module", () => {
    const mod = localizedMarkdownRoute(
      [
        { file: "guide.ja.md", locale: "ja", source: "---\ntrust: author\ntitle: JA\n---\n# JA\n" },
        { file: "guide.en.md", locale: "en", source: "---\ntrust: author\ntitle: EN\n---\n# EN\n" },
      ],
      { defaultLocale: "en", missingContent: "fallback" },
    );
    expect(mod.data.title).toBe("EN");
  });

  it("resolves load after a microtask turn", async () => {
    const mod = localizedMarkdownRoute(
      [{ file: "guide.en.md", locale: "en", source: "---\ntrust: author\n---\n# Body\n" }],
      { defaultLocale: "en", missingContent: "fallback" },
    );
    let settled = false;
    const { load } = mod;
    if (load === undefined) {
      throw new Error("localized module has no load");
    }
    const pending = load({ locale: "en" }).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    await pending;
    expect(settled).toBe(true);
  });
});
