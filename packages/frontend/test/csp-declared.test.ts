import { describe, expect, it } from "vite-plus/test";
import { contentSecurityPolicy } from "../src/routing/csp.ts";

describe("declared policy assembly", () => {
  it("keeps every undeclared directive at its default", () => {
    expect(contentSecurityPolicy({ directives: { "default-src": ["'none'"] } }, "abc")).toBe(
      "default-src 'none'; script-src 'self' 'nonce-abc'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; " +
        "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
        "form-action 'self'; frame-ancestors 'self'",
    );
    expect(contentSecurityPolicy({ directives: { "img-src": ["https:"] } }, "abc")).toBe(
      "default-src 'self'; script-src 'self' 'nonce-abc'; style-src 'self' 'unsafe-inline'; " +
        "img-src https:; font-src 'self' data:; connect-src 'self'; " +
        "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
        "form-action 'self'; frame-ancestors 'self'",
    );
  });

  it("assembles a declared script-src without a nonce in static output", () => {
    expect(contentSecurityPolicy({ directives: { "script-src": ["'self'"] } }, undefined)).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; " +
        "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
        "form-action 'self'; frame-ancestors 'self'",
    );
    expect(
      contentSecurityPolicy({ directives: { "script-src": ["'nonce'", "'self'"] } }, "abc"),
    ).toContain("script-src 'nonce-abc' 'self';");
  });

  it("emits a value-less directive declared as true", () => {
    expect(
      contentSecurityPolicy({ directives: { "upgrade-insecure-requests": true } }, "abc"),
    ).toBe(
      "default-src 'self'; script-src 'self' 'nonce-abc'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; " +
        "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
        "form-action 'self'; frame-ancestors 'self'; upgrade-insecure-requests",
    );
    expect(
      contentSecurityPolicy({ directives: { "upgrade-insecure-requests": true } }, undefined),
    ).toContain("; upgrade-insecure-requests");
  });

  it("starts the policy with a value-less directive declared first", () => {
    expect(contentSecurityPolicy({ directives: { "default-src": true } }, "abc")).toContain(
      "default-src; script-src 'self' 'nonce-abc';",
    );
  });

  it("emits a default directive declared as true without a value", () => {
    const policy = contentSecurityPolicy(
      { directives: { "connect-src": true, "script-src": true } },
      "abc",
      { dev: true },
    );
    expect(policy).toContain("; script-src;");
    expect(policy).toContain("; connect-src;");
    expect(policy).not.toContain("nonce-abc");
    expect(policy).not.toContain("ws:");
  });

  it("starts the policy at the first directive that carries sources", () => {
    expect(contentSecurityPolicy({ directives: { "default-src": [] } }, "abc")).toBe(
      "script-src 'self' 'nonce-abc'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; " +
        "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
        "form-action 'self'; frame-ancestors 'self'",
    );
    expect(
      contentSecurityPolicy(
        { directives: { "style-src": ["'nonce'", "'nonce'", "'self'", "'self'"] } },
        "abc",
      ),
    ).toContain("style-src 'nonce-abc' 'self';");
  });
});
