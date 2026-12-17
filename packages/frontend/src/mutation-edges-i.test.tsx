// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installClientNavigation } from "./client/navigation.ts";
import { focusHashTarget } from "./client/navigation-dom.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";
import { clickLink, spaRoutes } from "./client.test-helpers.tsx";

beforeEach(() => {
  vi.spyOn(globalThis, "scrollTo").mockImplementation(() => undefined);
  globalThis.history.pushState(null, "", "/");
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("hash focus and spa race edges", () => {
  it("focuses a single-character hash target", () => {
    document.body.innerHTML = '<div id="a">target</div>';
    const target = document.querySelector<HTMLElement>("#a");
    if (target === null) {
      throw new TypeError("target missing");
    }
    target.scrollIntoView = vi.fn();
    expect(focusHashTarget("/page#a")).toBe(true);
    expect(document.activeElement).toBe(target);
    expect(focusHashTarget("/page#")).toBe(false);
  });

  it("keeps the newer page when an older module import resolves late", async () => {
    document.head.innerHTML = "<title>Shell</title>";
    document.body.innerHTML =
      '<div data-kamski-client-root=""></div><a href="/app/items/7">seven</a><a href="/app/items">list</a>';
    globalThis.history.pushState(null, "", "/app/items");
    let releaseItem: (() => void) | undefined;
    const uninstall = installClientNavigation({
      fallback: vi.fn(),
      importModule: async (src: string) => {
        if (src.includes("item.js") && !src.includes("items.js")) {
          await new Promise<void>((resolve) => {
            releaseItem = resolve;
          });
          return { default: () => <main>stale item</main>, page: { title: "stale" } };
        }
        await Promise.resolve();
        return { default: () => <main>list page</main>, page: { title: "list" } };
      },
      lang: "en",
      routes: spaRoutes,
      title: "App",
    });
    await flush(6);
    clickLink("/app/items/7");
    await flush(6);
    clickLink("/app/items");
    await flush(12);
    expect(globalThis.location.pathname).toBe("/app/items");
    expect(document.querySelector("[data-kamski-client-root]")?.textContent).toContain("list page");
    releaseItem?.();
    await flush(12);
    expect(globalThis.location.pathname).toBe("/app/items");
    expect(document.querySelector("[data-kamski-client-root]")?.textContent).toContain("list page");
    expect(document.querySelector("[data-kamski-client-root]")?.textContent).not.toContain(
      "stale item",
    );
    uninstall();
  });

  it("focuses after a pop transition to a spa route", async () => {
    document.head.innerHTML = "<title>Shell</title>";
    document.body.innerHTML = '<div data-kamski-client-root=""></div><h1>Heading</h1>';
    globalThis.history.pushState(null, "", "/app/items");
    const uninstall = installClientNavigation({
      fallback: vi.fn(),
      importModule: async (src: string) => {
        await Promise.resolve();
        return { default: () => <main>{src}</main>, page: { title: src } };
      },
      lang: "en",
      routes: spaRoutes,
      title: "App",
    });
    await flush(6);
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    expect(document.activeElement).toBe(other);
    globalThis.history.pushState(null, "", "/app/items/8");
    globalThis.dispatchEvent(new PopStateEvent("popstate"));
    await flush(12);
    expect(globalThis.location.pathname).toBe("/app/items/8");
    expect(document.activeElement).not.toBe(other);
    uninstall();
  });
});
