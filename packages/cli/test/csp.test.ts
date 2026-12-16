import { describe, expect, it, vi } from "vite-plus/test";
import {
  contentSecurityPolicy,
  createStaticResolver,
  documentTail,
  generateCspNonce,
  headersFileRules,
  htmlHeaders,
  outcomeToResponse,
  resolveConfig,
  staticContentSecurityPolicy,
  staticHeaders,
  validateCspConfig,
} from "@kamski-js/frontend/internal";
import { staticHeadersSource } from "../src/build/headers-file.ts";

import { fakeEntry, rendered } from "./runtime-helpers.ts";

async function* streamBody(chunk: string): AsyncGenerator<string, [], undefined> {
  yield chunk;
  return [];
}

const DEFAULT_POLICY =
  "default-src 'self'; script-src 'self' 'nonce-abc'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; " +
  "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
  "form-action 'self'; frame-ancestors 'self'";

describe("generateCspNonce", () => {
  it("encodes the random bytes as base64url", () => {
    const bytes = [0, 1, 2, 3, 250, 251, 252, 253, 10, 20, 30, 40, 200, 210, 220, 230];
    const spy = vi.spyOn(crypto, "getRandomValues").mockImplementation((array) => {
      (array as Uint8Array).set(bytes);
      return array;
    });
    try {
      expect(generateCspNonce()).toBe(Buffer.from(bytes).toString("base64url"));
    } finally {
      spy.mockRestore();
    }
  });

  it("returns a fresh 128-bit base64url nonce per call", () => {
    const first = generateCspNonce(),
      second = generateCspNonce();
    expect(first).toMatch(/^[A-Za-z0-9_-]{22}$/u);
    expect(second).toMatch(/^[A-Za-z0-9_-]{22}$/u);
    expect(second).not.toBe(first);
  });
});

describe("contentSecurityPolicy", () => {
  it("builds the default policy around the request nonce", () => {
    expect(contentSecurityPolicy(undefined, "abc")).toBe(DEFAULT_POLICY);
    expect(contentSecurityPolicy(true, "abc")).toBe(DEFAULT_POLICY);
    expect(contentSecurityPolicy({}, "abc")).toBe(DEFAULT_POLICY);
    expect(contentSecurityPolicy({ directives: {} }, "abc")).toBe(DEFAULT_POLICY);
  });

  it("omits the nonce source for static output", () => {
    const policy = staticContentSecurityPolicy(undefined);
    expect(policy).toContain("script-src 'self';");
    expect(policy).not.toContain("nonce");
    expect(staticContentSecurityPolicy(undefined, true)).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' ws: wss:; " +
        "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
        "form-action 'self'; frame-ancestors 'self'",
    );
    expect(staticContentSecurityPolicy(false, true)).toBeUndefined();
    expect(staticContentSecurityPolicy(undefined)).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; " +
        "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
        "form-action 'self'; frame-ancestors 'self'",
    );
    expect(contentSecurityPolicy(undefined, "abc", { dev: true })).toBe(
      "default-src 'self'; script-src 'self' 'nonce-abc'; style-src 'self' 'unsafe-inline'; " +
        "img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' ws: wss:; " +
        "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
        "form-action 'self'; frame-ancestors 'self'",
    );
    expect(
      contentSecurityPolicy({ directives: { "img-src": ["https:"] } }, "abc", { dev: true }),
    ).toBe(
      "default-src 'self'; script-src 'self' 'nonce-abc'; style-src 'self' 'unsafe-inline'; " +
        "img-src https:; font-src 'self' data:; connect-src 'self' ws: wss:; " +
        "media-src 'self' data: blob: https:; object-src 'none'; base-uri 'self'; " +
        "form-action 'self'; frame-ancestors 'self'",
    );
  });

  it("returns no policy when the app declares csp: false", () => {
    expect(contentSecurityPolicy(false, "abc")).toBeUndefined();
  });

  it("replaces, adds, and removes directives, re-reading mutations of the validated config", () => {
    const validated = validateCspConfig({
      directives: {
        "connect-src": ["'self'", "https://api.example"],
        "frame-src": ["https://embed.example"],
        "img-src": [],
      },
    });
    const policy = contentSecurityPolicy(validated, "abc");
    expect(policy).toContain("connect-src 'self' https://api.example");
    expect(policy).toContain("frame-src https://embed.example");
    expect(policy).not.toContain("img-src");
    if (typeof validated === "object" && validated.directives !== undefined) {
      validated.directives["img-src"] = ["https://img.example"];
    }
    expect(contentSecurityPolicy(validated, "abc")).toContain("img-src https://img.example");
  });

  it("removing an undeclared directive and connect-src in dev keeps the rest", () => {
    const policy = contentSecurityPolicy(
      { directives: { "connect-src": [], "frame-src": [] } },
      "abc",
      { dev: true },
    );
    expect(policy).not.toContain("connect-src");
    expect(policy).not.toContain("frame-src");
    expect(policy).toContain("script-src 'self' 'nonce-abc'");
  });

  it("authorizes the framework nonce inside a declared script-src", () => {
    expect(
      contentSecurityPolicy({ directives: { "script-src": ["https://cdn.example"] } }, "abc"),
    ).toContain("script-src https://cdn.example 'nonce-abc'");
    expect(
      contentSecurityPolicy(
        { directives: { "script-src": ["'nonce'", "https://cdn.example"] } },
        "abc",
      ),
    ).toContain("script-src 'nonce-abc' https://cdn.example");
    expect(
      contentSecurityPolicy({ directives: { "script-src": ["'unsafe-inline'"] } }, "abc"),
    ).toContain("script-src 'unsafe-inline';");
    expect(contentSecurityPolicy({ directives: { "script-src": [] } }, "abc")).not.toContain(
      "script-src",
    );
  });

  it("drops a directive that only carried the nonce in static output", () => {
    const policy = contentSecurityPolicy(
      { directives: { "script-src": ["'nonce'"], "style-src": ["'nonce'"] } },
      undefined,
    );
    expect(policy).not.toContain("script-src");
    expect(policy).not.toContain("style-src");
  });

  it("resolves the nonce token in other directives and deduplicates sources", () => {
    const policy = contentSecurityPolicy(
      { directives: { "style-src": ["'nonce'", "'nonce'", "'self'", "'self'"] } },
      "abc",
    );
    expect(policy).toContain("style-src 'nonce-abc' 'self'");
  });

  it("adds websocket sources for the dev server only", () => {
    expect(contentSecurityPolicy(undefined, "abc", { dev: true })).toContain(
      "connect-src 'self' ws: wss:",
    );
    expect(contentSecurityPolicy(undefined, "abc", { dev: false })).toContain(
      "connect-src 'self';",
    );
    expect(
      contentSecurityPolicy({ directives: { "connect-src": [] } }, "abc", { dev: true }),
    ).not.toContain("connect-src");
    expect(
      contentSecurityPolicy({ directives: { "connect-src": ["ws:"] } }, "abc", { dev: true }),
    ).toContain("connect-src ws: wss:");
    expect(
      contentSecurityPolicy({ directives: { "connect-src": ["'nonce'"] } }, undefined, {
        dev: true,
      }),
    ).toContain("connect-src ws: wss:");
  });

  it("treats undefined directive sources as absent", () => {
    const directives = {
      "img-src": undefined,
      "worker-src": undefined,
    } as unknown as Record<string, string[]>;
    expect(contentSecurityPolicy({ directives }, "abc")).not.toContain("worker-src");
    expect(contentSecurityPolicy({ directives }, "abc")).not.toContain("img-src");
  });

  it("ignores directives inherited through the prototype", () => {
    const directives = Object.create({ "img-src": ["https:"] }) as Record<string, string[]>;
    expect(contentSecurityPolicy({ directives }, "abc")).toBe(
      contentSecurityPolicy(undefined, "abc"),
    );
  });
});

describe("validateCspConfig and config integration", () => {
  it("accepts booleans and directive declarations, deduplicating sources", () => {
    expect(validateCspConfig(true)).toBe(true);
    expect(validateCspConfig(false)).toBe(false);
    expect(validateCspConfig({})).toEqual({});
    expect(
      validateCspConfig({ directives: { "img-src": ["'self'", "'self'", "https:"] } }),
    ).toEqual({ directives: { "img-src": ["'self'", "https:"] } });
    expect(validateCspConfig({ directives: { "upgrade-insecure-requests": true } })).toEqual({
      directives: { "upgrade-insecure-requests": true },
    });
    expect(
      resolveConfig({ csp: { directives: { "upgrade-insecure-requests": true } } }).csp,
    ).toEqual({ directives: { "upgrade-insecure-requests": true } });
    expect(resolveConfig({ csp: false }).csp).toBe(false);
    expect(resolveConfig().csp).toBeUndefined();
  });

  it("rejects malformed declarations", () => {
    expect(() => validateCspConfig("strict")).toThrow("csp must be a boolean or an object");
    expect(() => validateCspConfig(null)).toThrow("csp must be a boolean or an object");
    expect(() => validateCspConfig({ reportOnly: true })).toThrow(
      'unknown key "csp.reportOnly": the only known key is directives',
    );
    expect(() => validateCspConfig({ directives: [] })).toThrow("csp.directives must be an object");
    expect(() => validateCspConfig({ directives: { "Script Src": [] } })).toThrow(
      "invalid directive name: Script Src",
    );
    expect(() => validateCspConfig({ directives: { "img-src!": [] } })).toThrow(
      "invalid directive name: img-src!",
    );
    expect(() => validateCspConfig({ directives: { "img-src": "https:" } })).toThrow(
      "csp.directives.img-src must be true or an array of sources",
    );
    expect(() => validateCspConfig({ directives: { "img-src": false } })).toThrow(
      "csp.directives.img-src must be true or an array of sources",
    );
    expect(() =>
      validateCspConfig({ directives: { "img-src": ["https:; script-src *"] } }),
    ).toThrow("invalid source");
    expect(() => validateCspConfig({ directives: { "img-src": [42] } })).toThrow("invalid source");
    expect(() => validateCspConfig({ directives: { "script-src": ["'nonce-fixed'"] } })).toThrow(
      "invalid source",
    );
    expect(() => resolveConfig({ csp: { directives: { "img-src": ["a b"] } } })).toThrow(
      "invalid source",
    );
  });
});

describe("security headers carrying the policy", () => {
  it("attaches the policy to HTML responses and static HTML only", () => {
    expect(htmlHeaders("default-src 'self'")["content-security-policy"]).toBe("default-src 'self'");
    expect(htmlHeaders()["content-security-policy"]).toBeUndefined();
    expect(staticHeaders("text/html; charset=utf-8", "default-src 'self'")).toMatchObject({
      "content-security-policy": "default-src 'self'",
      "x-frame-options": "SAMEORIGIN",
    });
    expect(staticHeaders("text/html; charset=utf-8")["content-security-policy"]).toBeUndefined();
    expect(staticHeaders("text/css", "default-src 'self'")).toEqual({
      "content-type": "text/css",
      "referrer-policy": "same-origin",
      "x-content-type-options": "nosniff",
    });
    expect(staticHeaders("image/svg+xml", "default-src 'self'")["content-security-policy"]).toBe(
      "sandbox",
    );
  });

  it("emits the static policy in the _headers rules for HTML files", () => {
    const withCsp = headersFileRules("default-src 'self'"),
      htmlRule = withCsp.find((rule) => rule.pattern === "/*.html");
    expect(htmlRule?.headers).toContainEqual(["Content-Security-Policy", "default-src 'self'"]);
    const withoutCsp = headersFileRules(),
      plainHtmlRule = withoutCsp.find((rule) => rule.pattern === "/*.html");
    expect(plainHtmlRule?.headers).toEqual([["X-Frame-Options", "SAMEORIGIN"]]);
    expect(staticHeadersSource(null, "default-src 'self'")).toContain(
      "/*.html\n\tX-Frame-Options: SAMEORIGIN\n\tContent-Security-Policy: default-src 'self'",
    );
  });

  it("serves static HTML under the static policy through the resolver", async () => {
    const resolve = createStaticResolver(
      "/dist",
      async () => new TextEncoder().encode("<p>hi</p>"),
      {
        csp: staticContentSecurityPolicy(undefined),
      },
    );
    const response = await resolve("/about.html", new Request("http://localhost/about.html"));
    expect(response?.headers.get("content-security-policy")).toContain("script-src 'self';");
    expect(response?.headers.get("content-security-policy")).not.toContain("nonce");
  });
});

describe("document tail script nonces", () => {
  const page = {
    bodyHtml: "",
    islands: [{ name: "Counter", props: "{}", src: "/assets/islands/counter.js", trigger: "load" }],
  } as never;

  it("stamps the nonce on payload, loader, and navigation scripts", () => {
    const tail = documentTail({
      loaderSrc: "/assets/client.js",
      navigationSrc: "/assets/client.js",
      page,
      scriptNonce: "abc",
      title: "T",
    });
    expect(tail).toContain('data-kamski-payload nonce="abc"');
    expect(tail).toContain('<script type="module" src="/assets/client.js" nonce="abc"></script>');
    expect(tail.match(/nonce="abc"/gu)).toHaveLength(3);
  });

  it("leaves static tails without a nonce attribute", () => {
    const tail = documentTail({ loaderSrc: "/assets/client.js", page, title: "T" });
    expect(tail).not.toContain("nonce=");
  });
});

describe("page responses under the framework policy", () => {
  const renderer = fakeEntry();

  it("generates a fresh nonce per document response and stamps its scripts", async () => {
    const options = {
      config: resolveConfig({ swapNavigation: true }),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: rendered("T", "body"),
      renderer,
    };
    const first = await outcomeToResponse(options),
      second = await outcomeToResponse(options);
    const firstPolicy = first?.headers.get("content-security-policy") ?? "",
      secondPolicy = second?.headers.get("content-security-policy") ?? "",
      firstNonce = /'nonce-(?<nonce>[^']+)'/u.exec(firstPolicy)?.groups?.nonce;
    expect(firstNonce).toMatch(/^[A-Za-z0-9_-]{22}$/u);
    expect(secondPolicy).not.toBe(firstPolicy);
    expect(await first?.text()).toContain(`nonce="${firstNonce}"`);
  });

  it("serves documents without a policy or nonce when csp is false", async () => {
    const response = await outcomeToResponse({
      config: resolveConfig({ swapNavigation: true, csp: false }),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: rendered("T", "body"),
      renderer,
    });
    expect(response?.headers.get("content-security-policy")).toBeNull();
    expect(await response?.text()).not.toContain("nonce=");
  });

  it("keeps the streaming nonce from the render result in header and tail", async () => {
    const response = await outcomeToResponse({
      config: resolveConfig({ swapNavigation: true }),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: {
        stream: {
          body: streamBody('<script nonce="stream-nonce">swap()</script>'),
          meta: undefined,
          nonce: "stream-nonce",
          title: "T",
        },
      },
      renderer,
    });
    expect(response?.headers.get("content-security-policy")).toContain("'nonce-stream-nonce'");
    const text = await response?.text();
    expect(text).toContain('<script nonce="stream-nonce">swap()</script>');
    expect(text).toContain('src="/assets/client.js" nonce="stream-nonce"');
  });

  it("generates the streaming nonce at response time when the result carries none", async () => {
    const response = await outcomeToResponse({
      config: resolveConfig({ swapNavigation: true }),
      dev: true,
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: { stream: { body: streamBody("<p>hi</p>"), meta: undefined, title: "T" } },
      renderer,
    });
    const policy = response?.headers.get("content-security-policy") ?? "",
      nonce = /'nonce-(?<nonce>[^']+)'/u.exec(policy)?.groups?.nonce;
    expect(nonce).toBeTruthy();
    expect(policy).toContain("connect-src 'self' ws: wss:");
    expect(await response?.text()).toContain(`nonce="${nonce}"`);
  });

  it("streams without a policy or nonce when csp is false", async () => {
    const response = await outcomeToResponse({
      config: resolveConfig({ swapNavigation: true, csp: false }),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: { stream: { body: streamBody("<p>hi</p>"), meta: undefined, title: "T" } },
      renderer,
    });
    expect(response?.headers.get("content-security-policy")).toBeNull();
    expect(await response?.text()).not.toContain("nonce=");
  });
});
