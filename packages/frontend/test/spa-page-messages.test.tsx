// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ClientRouteMatch } from "../src/client/route-table.ts";
import { createClientPageRenderer } from "../src/client/spa.ts";
import { notFound } from "../src/routing/load.ts";

function match(): ClientRouteMatch {
  return {
    locale: "en",
    params: { id: "7" },
    pathname: "/items/7",
    route: {
      layout: "/",
      navigation: "spa",
      pattern: "/items/[id]",
      render: "client",
      src: "/assets/pages/item.js",
    },
  };
}

async function flush(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

let root: HTMLDivElement;

beforeEach(() => {
  document.head.innerHTML = "<title>Shell</title>";
  document.body.innerHTML = '<div data-kamski-client-root=""></div>';
  const found = document.querySelector<HTMLDivElement>("[data-kamski-client-root]");
  if (found === null) {
    throw new TypeError("client root missing");
  }
  root = found;
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("createClientPageRenderer page messages and focus", () => {
  const pageMessages = {
    defaultLocale: "en",
    messages: {
      en: { loading: "Please wait", notFound: "Nothing here", retry: "Try again" },
      ja: {
        loadFailed: "読み込めませんでした",
        loading: "読み込み中",
        notFound: "見つかりません",
        retry: "再試行",
      },
    },
  };

  it("shows the dictionary loading text at once and focuses the heading", async () => {
    let resolveModule!: (mod: unknown) => void;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () =>
        new Promise((resolve) => {
          resolveModule = resolve;
        }),
      pageMessages,
      root,
    });
    const shown = renderer.show(
      { ...match(), locale: "ja" },
      { focus: true, onRedirect: vi.fn(), url: "/items/7" },
    );
    expect(root.querySelector('[role="status"]')?.textContent).toBe("読み込み中");
    expect(root.getAttribute("aria-busy")).toBe("true");
    resolveModule({
      default: () => (
        <main>
          <h1>項目</h1>
        </main>
      ),
    });
    await shown;
    expect(document.activeElement).toBe(root.querySelector("h1"));
    expect(root.querySelector("h1")?.getAttribute("tabindex")).toBe("-1");
  });

  it("renders dictionary error and not-found texts and focuses them", async () => {
    const failing = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>never</main>,
        page: {
          load: () => {
            throw new Error("offline");
          },
        },
      }),
      pageMessages,
      root,
    });
    await failing.show(
      { ...match(), locale: "ja" },
      { focus: true, onRedirect: vi.fn(), url: "/items/7" },
    );
    expect(root.querySelector('[role="alert"]')?.textContent).toContain("読み込めませんでした");
    expect(root.querySelector("button")?.textContent).toBe("再試行");
    expect(document.activeElement).toBe(root.querySelector('[role="alert"]'));
    const missing = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>never</main>,
        page: { load: () => notFound() },
      }),
      pageMessages,
      root,
    });
    await missing.show(
      { ...match(), locale: "ja" },
      { focus: true, onRedirect: vi.fn(), url: "/items/7" },
    );
    expect(root.querySelector("h1")?.textContent).toBe("見つかりません");
    expect(document.activeElement).toBe(root.querySelector("h1"));
  });

  it("focuses the root when the page has no heading and keeps focus on retry", async () => {
    let attempts = 0;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>plain</main>,
        page: {
          load: () => {
            attempts += 1;
            if (attempts === 1) {
              throw new Error("offline");
            }
            return {};
          },
        },
      }),
      root,
    });
    await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(document.activeElement).not.toBe(root.querySelector('[role="alert"]'));
    root.querySelector("button")?.click();
    await flush();
    expect(root.textContent).toContain("plain");
    expect(document.activeElement).toBe(root);
  });
});
