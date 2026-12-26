import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "./config.ts";

describe("resolveConfig site", () => {
  it("normalizes the site URL and rejects non-absolute or non-http(s) values", () => {
    expect(resolveConfig().site).toBeUndefined();
    expect(resolveConfig({ site: "https://example.com" }).site).toBe("https://example.com");
    expect(resolveConfig({ site: "https://example.com/" }).site).toBe("https://example.com");
    expect(() => resolveConfig({ site: "https://example.com/blog" })).toThrow(
      'kamski config: site must be an origin without a path prefix such as "https://example.com": serving under a path prefix is not supported, so remove "/blog" from kamski config: site',
    );
    expect(resolveConfig({ site: "http://localhost:8080" }).site).toBe("http://localhost:8080");
    expect(() => resolveConfig({ site: "example.com" })).toThrow(
      'site must be an absolute URL such as "https://example.com"',
    );
    expect(() => resolveConfig({ site: "/relative" })).toThrow("site must be an absolute URL");
    expect(() => resolveConfig({ site: "ftp://example.com" })).toThrow(
      'site must be an http(s) URL such as "https://example.com"',
    );
    expect(() => resolveConfig({ site: "https://user:secret-value@example.com" })).toThrow(
      /^kamski config: site must not contain credentials, query, or fragment$/u,
    );
  });
  it("declares the site override environment variable by name", () => {
    expect(resolveConfig().siteOverrideEnv).toBeUndefined();
    expect(
      resolveConfig({ site: "https://example.com", siteOverrideEnv: "SITE_URL" }).siteOverrideEnv,
    ).toBe("SITE_URL");
    expect(resolveConfig({ siteOverrideEnv: "SITE_URL" }).site).toBeUndefined();
    expect(() => resolveConfig({ siteOverrideEnv: "SITE-URL" })).toThrow(
      'kamski config: siteOverrideEnv must be an environment variable name such as "SITE_URL"',
    );
    expect(() => resolveConfig({ siteOverrideEnv: 42 } as never)).toThrow(
      "siteOverrideEnv must be an environment variable name",
    );
  });
});
