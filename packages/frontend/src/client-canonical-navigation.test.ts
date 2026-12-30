// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installClientNavigation } from "./client/navigation.ts";
import { servedClientPathname } from "./client/route-table.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";

const nextHtml =
  "<!doctype html><html><head><title>Next</title></head><body><main>next</main></body></html>";

function spies() {
  return {
    fallback: vi.fn(),
    fetchHtml: vi.fn(async (): Promise<string> => {
      await Promise.resolve();
      return nextHtml;
    }),
    remount: vi.fn(),
  };
}

beforeEach(() => {
  globalThis.history.pushState(null, "", "/");
  document.title = "Start";
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("canonical client navigation", () => {
  it("fetches and pushes the canonical URL for a swap link variant", async () => {
    document.body.innerHTML = '<main>current</main><a href="/next//?x=1">go</a>';
    const anchor = document.querySelector("a");
    if (!(anchor instanceof HTMLAnchorElement)) {
      throw new TypeError("anchor missing");
    }
    const parts = spies();
    const uninstall = installClientNavigation(parts);
    anchor.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flush();
    expect(parts.fetchHtml).toHaveBeenCalledWith("/next?x=1");
    expect(globalThis.location.pathname).toBe("/next");
    uninstall();
  });

  it("replaces a popstate variant with the canonical URL", async () => {
    const parts = spies();
    const uninstall = installClientNavigation(parts);
    globalThis.history.pushState({ kamskiScroll: 0 }, "", "/next/");
    globalThis.dispatchEvent(new PopStateEvent("popstate", { state: { kamskiScroll: 0 } }));
    await flush();
    expect(parts.fetchHtml).toHaveBeenCalledWith("/next");
    expect(globalThis.location.pathname).toBe("/next");
    uninstall();
  });

  it("replaces the boot URL of an spa variant with the canonical URL", () => {
    globalThis.history.pushState(null, "", "/app/items/1/?x=1");
    const uninstall = installClientNavigation({
      routes: [
        {
          layout: "/app",
          navigation: "spa",
          pattern: "/app/items/[id]",
          render: "client",
          src: "/assets/pages/item.js",
        },
      ],
    });
    expect(globalThis.location.pathname).toBe("/app/items/1");
    expect(globalThis.location.search).toBe("?x=1");
    uninstall();
  });

  it("keeps a variant that matches no declared route for the server to answer", () => {
    const routes = [{ layout: "/", navigation: "swap", pattern: "/next", render: "static" }];
    expect(servedClientPathname(routes as never, null, "/nope/")).toBe("/nope/");
    expect(servedClientPathname(undefined, null, "/next/")).toBe("/next");
  });
});
