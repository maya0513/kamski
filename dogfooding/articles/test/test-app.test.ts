import { describe, expect, it } from "vitest";
import { createTestApp } from "#kamski/testing";

describe("articles through createTestApp", () => {
  it("canonicalizes page URLs and serves public files", async () => {
    const app = await createTestApp({ env: { NODE_ENV: "test" } });
    const trailing = await app.request("/articles/?from=nav");
    expect(trailing.status).toBe(308);
    expect(trailing.headers.get("location")).toBe("/articles?from=nav");
    const doubled = await app.request("http://localhost//articles");
    expect(doubled.status).toBe(308);
    expect(doubled.headers.get("location")).toBe("/articles");
    const japanese = await app.request("/ja/about/");
    expect(japanese.status).toBe(308);
    expect(japanese.headers.get("location")).toBe("/ja/about");

    const stylesheet = await app.request("/style.css");
    expect(stylesheet.status).toBe(200);
    expect(stylesheet.headers.get("content-type")).toContain("text/css");
    expect(app.clientEnv).toEqual({});
  });
});
