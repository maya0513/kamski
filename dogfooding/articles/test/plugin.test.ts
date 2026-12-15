import { describe, expect, it } from "vite-plus/test";
import buildPlugin from "../lib/site-ops-build.ts";
import serverPlugin, { observedStatuses } from "../lib/site-ops-server.ts";

const context = {
  endpoints: [],
  feeds: ["/articles.xml"],
  lang: "en",
  pages: ["/", "/articles"],
  site: "https://field-notes.example",
  title: "Field Notes",
};

describe("site-ops plugin", () => {
  it("generates robots.txt and llms.txt from the build context", async () => {
    const contribution = await buildPlugin({ disallow: ["/search"] }),
      [robots, llms] = contribution.outputs;
    expect(robots?.path).toBe("/robots.txt");
    expect(llms?.path).toBe("/llms.txt");
    const robotsContent = robots?.content,
      llmsContent = llms?.content;
    if (typeof robotsContent !== "function" || typeof llmsContent !== "function") {
      throw new Error("site-ops outputs are produced from the build context");
    }
    expect(await robotsContent(context)).toBe(
      "User-agent: *\nDisallow: /search\nSitemap: https://field-notes.example/sitemap.xml\n",
    );
    expect(await robotsContent({ ...context, site: undefined })).toBe(
      "User-agent: *\nDisallow: /search\n",
    );
    expect(await llmsContent(context)).toBe(
      "# Field Notes\n\n## Pages\n\n- https://field-notes.example/\n- https://field-notes.example/articles\n",
    );
    expect(await llmsContent({ ...context, site: undefined })).toContain("- /\n");
    expect(() => buildPlugin({ disallow: "search" as never })).toThrow(
      "disallow must be an array of absolute paths",
    );
    expect(() => buildPlugin({ disallow: ["search"] })).toThrow(
      "disallow must be an array of absolute paths",
    );
    expect(() => buildPlugin({ disallow: [3 as never] })).toThrow(
      "disallow must be an array of absolute paths",
    );
  });

  it("stamps server timing, marks search pages noindex, and observes responses", async () => {
    const contribution = serverPlugin({ noindexPaths: ["/search"] }),
      middleware = contribution.middleware;
    if (middleware === undefined) {
      throw new Error("site-ops server plugin declares middleware");
    }
    const search = await middleware(
      new Request("https://field-notes.example/search"),
      async () => new Response("search"),
    );
    expect(search.headers.get("server-timing")).toMatch(/^app;dur=\d+\.\d$/u);
    expect(search.headers.get("x-robots-tag")).toBe("noindex");
    const home = await middleware(
      new Request("https://field-notes.example/"),
      async () => new Response("home"),
    );
    expect(home.headers.get("x-robots-tag")).toBeNull();
    observedStatuses.length = 0;
    contribution.hooks?.onResponse?.(
      { durationMs: 1, headers: new Headers(), status: 200 },
      {
        headers: new Headers(),
        method: "GET",
        requestId: "id",
        url: "https://field-notes.example/",
      },
      undefined,
    );
    expect(observedStatuses).toEqual([200]);
    expect(() => serverPlugin({ noindexPaths: "search" as never })).toThrow(
      "noindexPaths must be an array of absolute paths",
    );
    expect(() => serverPlugin({ noindexPaths: ["search"] })).toThrow(
      "noindexPaths must be an array of absolute paths",
    );
    expect(() => serverPlugin({ noindexPaths: [3 as never] })).toThrow(
      "noindexPaths must be an array of absolute paths",
    );
  });
});
