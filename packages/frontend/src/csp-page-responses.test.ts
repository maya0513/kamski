import { describe, expect, it } from "vite-plus/test";
import { outcomeToResponse, resolveConfig } from "./internal.ts";
import { fakeEntry, rendered } from "./runtime.test-helpers.ts";

async function* streamBody(chunk: string): AsyncGenerator<string, [], undefined> {
  yield chunk;
  return [];
}

describe("page responses for browser-rendered pages", () => {
  it("emits one loader script for a shell without islands", async () => {
    const outcome = rendered("Shell", '<div data-kamski-client-root=""></div>');
    const response = await outcomeToResponse({
      config: resolveConfig({}),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: { ...outcome, clientPage: true },
      renderer: fakeEntry(),
    });
    const text = await response?.text();
    expect(text?.match(/\/assets\/client\.js/gu)).toHaveLength(1);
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
      config: resolveConfig({
        csp: false,
        pwa: {
          backgroundColor: "#ffffff",
          icons: [{ sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
          name: "Notes",
          themeColor: "#111111",
        },
        swapNavigation: true,
      }),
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
      config: resolveConfig({
        csp: false,
        pwa: {
          backgroundColor: "#ffffff",
          icons: [{ sizes: "any", src: "/icon.svg", type: "image/svg+xml" }],
          name: "Notes",
          themeColor: "#111111",
        },
        swapNavigation: true,
      }),
      hasNotfound: false,
      loaderSrc: "/assets/client.js",
      outcome: { stream: { body: streamBody("<p>hi</p>"), meta: undefined, title: "T" } },
      renderer,
    });
    expect(response?.headers.get("content-security-policy")).toBeNull();
    expect(await response?.text()).not.toContain("nonce=");
  });
});
