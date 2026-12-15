import { describe, expect, it } from "vite-plus/test";
import { renderMarkdown } from "../src/render/markdown.ts";
import { sanitizeMarkdownHtml } from "../src/render/markdown-sanitize.ts";

describe("sanitizeMarkdownHtml", () => {
  it("keeps allowed markup and attributes", () => {
    expect(
      sanitizeMarkdownHtml(
        '<p class="lead" id="intro" title="A &copy; B" lang="en" dir="ltr" hidden data-note="x" aria-label="y">Hi <strong>there</strong></p>',
      ),
    ).toBe(
      '<p class="lead" id="intro" title="A © B" lang="en" dir="ltr" hidden data-note="x" aria-label="y">Hi <strong>there</strong></p>',
    );
    expect(sanitizeMarkdownHtml("<details open><summary>More</summary>Body</details>")).toBe(
      "<details open><summary>More</summary>Body</details>",
    );
    expect(sanitizeMarkdownHtml('<details open="open">Body</details>')).toBe(
      '<details open="open">Body</details>',
    );
    expect(
      sanitizeMarkdownHtml(
        '<img src="/a.png" alt="A" width="640" height="480" loading="lazy" decoding="async">',
      ),
    ).toBe('<img src="/a.png" alt="A" width="640" height="480" loading="lazy" decoding="async">');
    expect(
      sanitizeMarkdownHtml(
        '<video src="/v.mp4" controls muted loop playsinline poster="/p.png" preload="metadata"></video>',
      ),
    ).toBe(
      '<video src="/v.mp4" controls muted loop playsinline poster="/p.png" preload="metadata"></video>',
    );
    expect(sanitizeMarkdownHtml('<a href="https://example.com" target="_blank">x</a>')).toBe(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">x</a>',
    );
    expect(sanitizeMarkdownHtml('<a href="/x" rel="nofollow sponsored bogus">x</a>')).toBe(
      '<a href="/x" rel="nofollow sponsored">x</a>',
    );
    expect(sanitizeMarkdownHtml('<a href="/x" rel="bogus" target="_self">x</a>')).toBe(
      '<a href="/x" target="_self">x</a>',
    );
    expect(sanitizeMarkdownHtml('<a href="/file" download>file</a>')).toBe(
      '<a href="/file" download>file</a>',
    );
    expect(sanitizeMarkdownHtml('<a href="/file" download="file.txt">file</a>')).toBe(
      '<a href="/file" download="file.txt">file</a>',
    );
  });

  it("removes dangerous elements with their content", () => {
    const html = sanitizeMarkdownHtml(
      '<p>before</p><script>alert(1)</script><style>p{}</style><iframe src="/x"></iframe><svg><a xlink:href="javascript:alert(1)">x</a></svg><math><mi>x</mi></math><form><button formaction="javascript:alert(1)">go</button></form><p>after</p>',
    );
    expect(html).toBe("<p>before</p><p>after</p>");
    expect(sanitizeMarkdownHtml("<script><script>alert(1)</script>still</script>ok")).toBe("ok");
    expect(sanitizeMarkdownHtml("<svg><circle></circle></svg>ok")).toBe("ok");
    expect(sanitizeMarkdownHtml("<unknown-tag>kept</unknown-tag>")).toBe("kept");
    expect(sanitizeMarkdownHtml('<input value="x"><meta http-equiv="refresh" content="0">ok')).toBe(
      "ok",
    );
  });

  it("removes event handlers and unsafe attributes", () => {
    expect(sanitizeMarkdownHtml('<img src="x" onerror="alert(1)" style="color:red">')).toBe(
      '<img src="x">',
    );
    expect(sanitizeMarkdownHtml("<details open ontoggle=alert(1)>x</details>")).toBe(
      "<details open>x</details>",
    );
    expect(sanitizeMarkdownHtml('<p onclick = "x()" 1bad="y" class="a" class="b">t</p>')).toBe(
      '<p class="a">t</p>',
    );
    expect(
      sanitizeMarkdownHtml('<img src="x" width="10px" height="20" loading="slow" decoding="fast">'),
    ).toBe('<img src="x" height="20">');
    expect(sanitizeMarkdownHtml('<p dir="sideways">t</p>')).toBe("<p>t</p>");
    expect(sanitizeMarkdownHtml('<a href="/x" ping="https://example.com">x</a>')).toBe(
      '<a href="/x">x</a>',
    );
    expect(
      sanitizeMarkdownHtml('<table background="javascript:alert(1)"><tr><td>x</td></tr></table>'),
    ).toBe("<table><tr><td>x</td></tr></table>");
  });

  it("rejects unsafe URL schemes however they are encoded", () => {
    const payloads = [
      '<a href="javascript:alert(1)">x</a>',
      '<a href="&#106;avascript:alert(1)">x</a>',
      '<a href="&#x6a;avascript:alert(1)">x</a>',
      '<a href="java&Tab;script:alert(1)">x</a>',
      '<a href="java&NewLine;script:alert(1)">x</a>',
      '<a href=" javascript:alert(1)">x</a>',
      "<a href=javascript:alert(1)>x</a>",
      "<a href='vbscript:msgbox'>x</a>",
      '<a href="data:text/html,<script>alert(1)</script>">x</a>',
      '<img src="data:text/html;base64,PHNjcmlwdD4=">',
      '<img src="mailto:someone@example.com">',
      '<blockquote cite="javascript:alert(1)">x</blockquote>',
    ];
    for (const payload of payloads) {
      expect(sanitizeMarkdownHtml(payload)).not.toMatch(/href=|src=|cite=/u);
    }
    expect(sanitizeMarkdownHtml('<a href="mailto:someone@example.com">mail</a>')).toContain(
      'href="mailto:someone@example.com"',
    );
    expect(sanitizeMarkdownHtml('<a href="tel:+810000000000">call</a>')).toContain("href=");
    expect(sanitizeMarkdownHtml('<img src="data:image/png;base64,iVBORw0KGgo=">')).toContain(
      "src=",
    );
    expect(
      sanitizeMarkdownHtml('<video poster="data:image/webp;base64,UklGRg=="></video>'),
    ).toContain("poster=");
    expect(sanitizeMarkdownHtml('<a href="//example.com/x">x</a>')).toContain("href=");
    expect(sanitizeMarkdownHtml('<a href="#fragment">x</a>')).toContain("href=");
  });

  it("decodes entities in attribute values and escapes them again", () => {
    expect(
      sanitizeMarkdownHtml('<p title="&lt;tag&gt; &amp; &quot;q&quot; &apos;a&apos;">x</p>'),
    ).toBe("<p title=\"&lt;tag&gt; &amp; &quot;q&quot; 'a'\">x</p>");
    expect(
      sanitizeMarkdownHtml('<p title="&#65;&#X42;&#0;&#x110000;&#xD800;&unknown;">x</p>'),
    ).toBe('<p title="AB���&amp;unknown;">x</p>');
    expect(
      sanitizeMarkdownHtml(
        '<p title="a&colon;b&sol;c&hellip;&mdash;&ndash;&nbsp;&reg;&trade;">x</p>',
      ),
    ).toContain("a:b/c…—– ®™");
  });

  it("handles malformed markup without emitting it", () => {
    expect(sanitizeMarkdownHtml("plain text")).toBe("plain text");
    expect(sanitizeMarkdownHtml("a < b")).toBe("a &lt; b");
    expect(sanitizeMarkdownHtml("<!-- comment --><p>x</p>")).toBe("<p>x</p>");
    expect(sanitizeMarkdownHtml("<p>x</p><!-- unclosed")).toBe("<p>x</p>");
    expect(sanitizeMarkdownHtml("<!doctype html><p>x</p>")).toBe("<p>x</p>");
    expect(sanitizeMarkdownHtml("<?php echo 1 ?><p>x</p>")).toBe("<p>x</p>");
    expect(sanitizeMarkdownHtml("<!doctype html")).toBe("");
    expect(sanitizeMarkdownHtml('<p title="unclosed>x</p>')).toBe("");
    expect(sanitizeMarkdownHtml("<p>x</p><span")).toBe("<p>x</p>");
    expect(sanitizeMarkdownHtml("</p>text</script>")).toBe("</p>text");
    expect(sanitizeMarkdownHtml("<a href>x</a>")).toBe("<a>x</a>");
    expect(sanitizeMarkdownHtml("<script>a < b</script>ok")).toBe("ok");
    expect(sanitizeMarkdownHtml("<script>alert(1)")).toBe("");
    expect(sanitizeMarkdownHtml("<p title='single > quote'>x</p>")).toBe(
      '<p title="single &gt; quote">x</p>',
    );
  });

  it("sanitizes raw HTML coming through markdown", () => {
    expect(renderMarkdown('<a href="&#106;avascript:alert(1)">x</a>')).toBe("<p><a>x</a></p>\n");
    expect(renderMarkdown("<img src=x onerror=alert(1)>")).toBe('<img src="x">');
    expect(renderMarkdown("# Hi\n\nSafe **text**.\n")).toContain("<strong>text</strong>");
  });
});
