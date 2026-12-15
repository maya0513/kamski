import { describe, expect, it } from "vite-plus/test";
import { devErrorHtml, devErrorInfo, devErrorResponse, wantsHtml } from "../src/dev/dev-error.ts";

describe("dev error page", () => {
  it("renders the title, message, pathname, and stack escaped", () => {
    const html = devErrorHtml({
      message: 'boom <script>alert("x")</script>',
      pathname: "/live?a=<b>",
      stack: "Error: boom\n at <anonymous>",
      title: "Build failed",
    });
    expect(html).toContain("<h1>Build failed</h1>");
    expect(html).toContain("boom &lt;script&gt;");
    expect(html).not.toContain('<script>alert("x")</script>');
    expect(html).toContain("/live?a=&lt;b&gt;");
    expect(html).toContain("at &lt;anonymous&gt;");
    expect(html).toContain("/__kamski/reload");
  });

  it("omits the stack and pathname sections when they are absent", () => {
    const html = devErrorHtml({ message: "plain", title: "Page error" });
    expect(html).not.toContain("<h2>Stack</h2>");
    expect(html).not.toContain("Request:");
  });

  it("omits a stack that only repeats the message", () => {
    const html = devErrorHtml({ message: "plain", stack: "plain", title: "Page error" });
    expect(html).not.toContain("<h2>Stack</h2>");
  });

  it("answers HTML for browser accepts and text for JSON accepts", async () => {
    const info = { message: "boom", title: "Build failed" };
    const html = devErrorResponse(info, "text/html,application/xhtml+xml");
    expect(html.status).toBe(500);
    expect(html.headers.get("content-type")).toContain("text/html");
    expect(await html.text()).toContain("boom");
    const text = devErrorResponse(info, "application/json");
    expect(text.headers.get("content-type")).toContain("text/plain");
    expect(await text.text()).toBe("Build failed: boom");
    expect(wantsHtml(undefined)).toBe(true);
    expect(wantsHtml(null)).toBe(true);
    expect(wantsHtml("*/*")).toBe(true);
    expect(wantsHtml("application/json")).toBe(false);
  });

  it("describes Error and non-Error failures", () => {
    const error = new Error("kaput");
    expect(devErrorInfo("Page error", error, "/x")).toEqual({
      message: "kaput",
      pathname: "/x",
      stack: error.stack,
      title: "Page error",
    });
    expect(devErrorInfo("Page error", "string failure")).toEqual({
      message: "string failure",
      pathname: undefined,
      title: "Page error",
    });
  });
});
