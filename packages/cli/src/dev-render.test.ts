import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "@kamski-js/frontend/internal";
import type { DevState } from "./dev/dev.ts";
import { notFoundResponse, outcomeToResponse } from "./dev/dev-render.ts";

interface PageOutcome {
  page: { bodyHtml: string; islands: [] };
  title: string;
}

function pageOutcome(bodyHtml: string): PageOutcome {
  return { page: { bodyHtml, islands: [] }, title: "T" };
}

function fakeState(options: {
  swapNavigation?: boolean;
  csp?: boolean;
  hasNotfound?: boolean;
  renderRoute?(pattern: string): Promise<PageOutcome>;
  calls?: string[];
}): DevState {
  const renderRoute = async (pattern: string): Promise<PageOutcome> => {
    options.calls?.push(pattern);
    await Promise.resolve();
    return options.renderRoute === undefined
      ? pageOutcome("<p>custom</p>")
      : options.renderRoute(pattern);
  };
  return {
    config: resolveConfig({
      swapNavigation: options.swapNavigation ?? false,
      ...(options.csp === undefined ? {} : { csp: options.csp }),
    }),
    feeds: new Map(),
    hasError: false,
    hasNotfound: options.hasNotfound ?? false,
    buildModule: { renderRoute },
    module: { renderRoute },
    pages: null,
  } as unknown as DevState;
}

describe("outcomeToResponse page outcomes and swap navigation", () => {
  it("includes the navigation loader script when swap navigation is enabled", async () => {
    const state = fakeState({ swapNavigation: true });
    const response = await outcomeToResponse({
      loaderSrc: "/assets/client.js",
      outcome: pageOutcome("<p>hi</p>") as never,
      state,
    });
    const html = await response?.text();
    expect(html).toMatch(
      /<script type="module" src="\/assets\/client\.js" nonce="[A-Za-z0-9_-]+"><\/script>/u,
    );
  });

  it("serves dev scripts without a nonce or policy when csp is false", async () => {
    const state = fakeState({ swapNavigation: true, csp: false });
    const response = await outcomeToResponse({
      loaderSrc: "/assets/client.js",
      outcome: pageOutcome("<p>hi</p>") as never,
      state,
    });
    expect(response?.headers.get("content-security-policy")).toBeNull();
    const html = await response?.text();
    expect(html).toContain('<script type="module" src="/@vite/client"></script>');
    expect(html).not.toContain("nonce=");
  });

  it("omits the navigation loader script when swap navigation is disabled", async () => {
    const state = fakeState({ swapNavigation: false });
    const response = await outcomeToResponse({
      loaderSrc: "/assets/client.js",
      outcome: pageOutcome("<p>hi</p>") as never,
      state,
    });
    const html = await response?.text();
    expect(html).not.toContain('src="/assets/client.js"');
    expect(html).toContain("<p>hi</p>");
  });
});

describe("notFoundResponse and notfound outcomes", () => {
  it("renders the custom 404 page through the /404 route", async () => {
    const calls: string[] = [];
    const state = fakeState({ calls, hasNotfound: true });
    const response = await notFoundResponse(state, "/assets/client.js");
    expect(calls).toEqual(["/404"]);
    expect(response.status).toBe(404);
    expect(await response.text()).toContain("<p>custom</p>");
  });

  it("turns a notfound outcome into a 404 response instead of null", async () => {
    const state = fakeState({ hasNotfound: false });
    const response = await outcomeToResponse({
      loaderSrc: "/assets/client.js",
      outcome: { notfound: true } as never,
      state,
    });
    expect(response).toBeInstanceOf(Response);
    expect(response?.status).toBe(404);
    expect(await response?.text()).toBe("not found");
  });
});
