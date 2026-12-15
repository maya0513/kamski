import { beforeEach, describe, expect, it } from "vite-plus/test";
import {
  clearMarkdownRenderCache,
  markdownRenderCacheSize,
  renderMarkdown,
} from "../src/render/markdown.ts";

describe("renderMarkdown cache", () => {
  beforeEach(() => {
    clearMarkdownRenderCache();
  });

  it("renders a repeated body from the cache", () => {
    const body = "# Title\n\nSome *text*.\n";
    const first = renderMarkdown(body);
    expect(markdownRenderCacheSize()).toBe(1);
    const second = renderMarkdown(body);
    expect(second).toBe(first);
    expect(markdownRenderCacheSize()).toBe(1);
    renderMarkdown("# Other\n");
    expect(markdownRenderCacheSize()).toBe(2);
  });

  it("caches the sanitized form", () => {
    const body = 'Text <script>alert("x")</script> more\n';
    const first = renderMarkdown(body);
    expect(first).not.toContain("<script>");
    expect(renderMarkdown(body)).toBe(first);
    expect(markdownRenderCacheSize()).toBe(1);
  });

  it("evicts the oldest entries past the entry bound", () => {
    for (let i = 0; i < 1600; i += 1) {
      renderMarkdown(`post ${i}\n`);
    }
    expect(markdownRenderCacheSize()).toBe(512);
    renderMarkdown("post 1599\n");
    expect(markdownRenderCacheSize()).toBe(512);
    renderMarkdown("post 0\n");
    expect(markdownRenderCacheSize()).toBe(512);
  });

  it("evicts entries past the size bound and skips oversized bodies", () => {
    const chunk = "word ".repeat(20_000);
    for (let i = 0; i < 40; i += 1) {
      renderMarkdown(`post ${i} ${chunk}\n`);
    }
    expect(markdownRenderCacheSize()).toBeLessThan(40);
    const sizeBefore = markdownRenderCacheSize();
    const huge = `huge\n\n\`\`\`\n${"x".repeat(4_500_000)}\n\`\`\`\n`;
    const html = renderMarkdown(huge);
    expect(html).toContain("huge");
    expect(markdownRenderCacheSize()).toBe(sizeBefore);
  });

  it("clears the cache", () => {
    renderMarkdown("# Title\n");
    expect(markdownRenderCacheSize()).toBe(1);
    clearMarkdownRenderCache();
    expect(markdownRenderCacheSize()).toBe(0);
  });

  it("caches an entry that exactly fills the size bound", () => {
    renderMarkdown("a".repeat(2_097_148));
    expect(markdownRenderCacheSize()).toBe(1);
  });

  it("keeps entries whose total exactly fills the size bound", () => {
    renderMarkdown("a".repeat(1000));
    renderMarkdown("b".repeat(2_096_144));
    expect(markdownRenderCacheSize()).toBe(2);
  });

  it("keeps recency across repeated hits on one body", () => {
    const small = "a".repeat(10);
    renderMarkdown(small);
    renderMarkdown("b".repeat(1_100_000));
    for (let index = 0; index < 9000; index += 1) {
      renderMarkdown(small);
    }
    renderMarkdown("c".repeat(1_100_000));
    expect(markdownRenderCacheSize()).toBe(2);
    expect(renderMarkdown(small)).toContain("a");
  });

  it("refreshes recency on a cache hit before evicting", () => {
    const small = "a".repeat(10);
    renderMarkdown(small);
    renderMarkdown("b".repeat(1_100_000));
    renderMarkdown(small);
    renderMarkdown("c".repeat(1_100_000));
    expect(markdownRenderCacheSize()).toBe(2);
  });
});
