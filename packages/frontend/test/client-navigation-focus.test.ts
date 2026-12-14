// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installClientNavigation } from "../src/client/navigation.ts";

function setupLink(href: string): HTMLAnchorElement {
  document.body.innerHTML = `<main>current</main><a href="${href}">go</a>`;
  const anchor = document.querySelector("a");
  if (!(anchor instanceof HTMLAnchorElement)) {
    throw new TypeError("anchor missing");
  }
  return anchor;
}

function click(el: Element): void {
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
}

async function flush(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function spies(html: string) {
  return {
    fallback: vi.fn(),
    fetchHtml: vi.fn(async (): Promise<string> => html),
    remount: vi.fn(),
  };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("installClientNavigation focus", () => {
  beforeEach(() => {
    globalThis.history.pushState(null, "", "/");
  });

  it("focuses the heading of the swapped document", async () => {
    const anchor = setupLink("/next"),
      parts = spies(
        "<!doctype html><html><head><title>Next</title></head><body><main><h1>Next page</h1></main></body></html>",
      ),
      uninstall = installClientNavigation(parts);
    click(anchor);
    await flush();
    const heading = document.body.querySelector("h1");
    expect(document.activeElement).toBe(heading);
    expect(heading?.getAttribute("tabindex")).toBe("-1");
    uninstall();
  });

  it("keeps an existing heading tabindex", async () => {
    const anchor = setupLink("/next"),
      parts = spies(
        '<!doctype html><html><head><title>Next</title></head><body><main><h1 tabindex="0">Next page</h1></main></body></html>',
      ),
      uninstall = installClientNavigation(parts);
    click(anchor);
    await flush();
    expect(document.body.querySelector("h1")?.getAttribute("tabindex")).toBe("0");
    uninstall();
  });
});
