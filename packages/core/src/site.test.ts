import { describe, expect, it } from "vite-plus/test";
import {
  absoluteSiteUrl,
  assertSiteOverrideEnvName,
  normalizeSiteUrl,
  resolveSite,
} from "./site.ts";

describe("normalizeSiteUrl", () => {
  it("keeps the origin and drops trailing slashes", () => {
    expect(normalizeSiteUrl("https://example.com", "site")).toBe("https://example.com");
    expect(normalizeSiteUrl("https://example.com/", "site")).toBe("https://example.com");
    expect(normalizeSiteUrl("https://example.com///", "site")).toBe("https://example.com");
    expect(normalizeSiteUrl("http://localhost:8080/", "site")).toBe("http://localhost:8080");
  });

  it("rejects a path prefix instead of promising prefix serving", () => {
    expect(() => normalizeSiteUrl("https://example.com/blog", "site")).toThrow(
      'site must be an origin without a path prefix such as "https://example.com": serving under a path prefix is not supported, so remove "/blog" from site',
    );
    expect(() => normalizeSiteUrl("https://example.com/blog/", "kamski config: site")).toThrow(
      'remove "/blog/" from kamski config: site',
    );
    expect(() => normalizeSiteUrl("http://localhost:8080/app", "SITE_URL")).toThrow(
      'remove "/app" from SITE_URL',
    );
  });

  it("rejects values that are not absolute http(s) base URLs", () => {
    expect(() => normalizeSiteUrl(42, "site")).toThrow(
      'site must be an absolute URL such as "https://example.com"',
    );
    expect(() => normalizeSiteUrl("example.com", "site")).toThrow("site must be an absolute URL");
    expect(() => normalizeSiteUrl("/relative", "site")).toThrow("site must be an absolute URL");
    expect(() => normalizeSiteUrl("ftp://example.com", "site")).toThrow(
      'site must be an http(s) URL such as "https://example.com"',
    );
    expect(() => normalizeSiteUrl("https://user:secret@example.com", "site")).toThrow(
      "site must not contain credentials, query, or fragment",
    );
    expect(() => normalizeSiteUrl("https://example.com/?x=1", "site")).toThrow(
      "site must not contain credentials, query, or fragment",
    );
    expect(() => normalizeSiteUrl("https://example.com/#top", "site")).toThrow(
      "site must not contain credentials, query, or fragment",
    );
  });
});

describe("assertSiteOverrideEnvName", () => {
  it("accepts environment variable names and rejects other shapes", () => {
    expect(assertSiteOverrideEnvName("SITE_URL", "siteOverrideEnv")).toBe("SITE_URL");
    expect(assertSiteOverrideEnvName("_SITE2", "siteOverrideEnv")).toBe("_SITE2");
    for (const value of ["", "2SITE", "SITE-URL", "SITE URL", 42, undefined]) {
      expect(() => assertSiteOverrideEnvName(value, "siteOverrideEnv")).toThrow(
        'siteOverrideEnv must be an environment variable name such as "SITE_URL"',
      );
    }
  });
});

describe("resolveSite", () => {
  it("returns undefined when nothing is declared", () => {
    expect(resolveSite({}, {})).toBeUndefined();
    expect(resolveSite({ siteOverrideEnv: "SITE_URL" }, {})).toBeUndefined();
  });

  it("normalizes the declared site", () => {
    expect(resolveSite({ site: "https://example.com/" }, {})).toBe("https://example.com");
  });

  it("rejects a path prefix in the declared site and in the override value", () => {
    expect(() => resolveSite({ site: "https://example.com/blog" }, {})).toThrow(
      "serving under a path prefix is not supported",
    );
    expect(() =>
      resolveSite(
        { site: "https://example.com", siteOverrideEnv: "SITE_URL" },
        { SITE_URL: "https://preview.example/app/" },
      ),
    ).toThrow('remove "/app/" from SITE_URL');
  });

  it("prefers the declared override environment variable over the declared site", () => {
    const declaration = { site: "https://example.com", siteOverrideEnv: "SITE_URL" };
    expect(resolveSite(declaration, { SITE_URL: "https://preview.example/" })).toBe(
      "https://preview.example",
    );
    expect(resolveSite(declaration, {})).toBe("https://example.com");
    expect(
      resolveSite({ siteOverrideEnv: "SITE_URL" }, { SITE_URL: "http://localhost:5173" }),
    ).toBe("http://localhost:5173");
  });

  it("reads the override from the process environment when no env is bound", () => {
    process.env.KAMSKI_TEST_SITE_URL = "https://staging.example";
    try {
      expect(
        resolveSite({ site: "https://example.com", siteOverrideEnv: "KAMSKI_TEST_SITE_URL" }),
      ).toBe("https://staging.example");
    } finally {
      delete process.env.KAMSKI_TEST_SITE_URL;
    }
  });

  it("fails instead of falling back when the override value is not a site URL", () => {
    const declaration = { site: "https://example.com", siteOverrideEnv: "SITE_URL" };
    expect(() => resolveSite(declaration, { SITE_URL: "not a url" })).toThrow(
      'SITE_URL must be an absolute URL such as "https://example.com"',
    );
    expect(() => resolveSite({ site: "not a url" }, {})).toThrow("site must be an absolute URL");
    expect(() => resolveSite({ siteOverrideEnv: "SITE-URL" }, {})).toThrow(
      "siteOverrideEnv must be an environment variable name",
    );
  });
});

describe("absoluteSiteUrl", () => {
  it("joins the path onto the site origin", () => {
    expect(absoluteSiteUrl("https://example.com", "/reset-password?token=abc")).toBe(
      "https://example.com/reset-password?token=abc",
    );
    expect(absoluteSiteUrl("https://example.com/", "/")).toBe("https://example.com/");
    expect(absoluteSiteUrl("http://localhost:5173", "/api/auth/oauth/callback")).toBe(
      "http://localhost:5173/api/auth/oauth/callback",
    );
  });

  it("rejects a site carrying a path prefix", () => {
    expect(() => absoluteSiteUrl("https://example.com/blog", "/reset-password")).toThrow(
      "serving under a path prefix is not supported",
    );
  });

  it("throws instead of returning a relative URL when no site is declared", () => {
    expect(() => absoluteSiteUrl(undefined, "/reset-password")).toThrow(
      'cannot build an absolute URL for "/reset-password" without a site',
    );
  });

  it("rejects paths that are not site-relative", () => {
    for (const path of [
      "reset-password",
      "",
      "//evil.example/reset",
      String.raw`/\evil.example`,
      42,
    ]) {
      expect(() => absoluteSiteUrl("https://example.com", path as string)).toThrow(
        'absoluteSiteUrl path must be a site-relative path starting with a single "/"',
      );
    }
  });
});
