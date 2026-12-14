// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ClientRouteMatch } from "../src/client/route-table.ts";
import { createClientPageRenderer } from "../src/client/spa.ts";
import { notFound, redirect } from "../src/routing/load.ts";

function match(pattern = "/items/[id]", params?: Record<string, string>): ClientRouteMatch {
  return {
    locale: "en",
    params: params ?? { id: "7" },
    pathname: "/items/7",
    route: {
      layout: "/",
      navigation: "spa",
      pattern,
      render: "client",
      src: "/assets/pages/item.js",
    },
  };
}

async function sequentially<T>(
  items: readonly T[],
  run: (item: T) => Promise<void>,
): Promise<void> {
  const [first, ...rest] = items;
  if (first === undefined) {
    return;
  }
  await run(first);
  await sequentially(rest, run);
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
  globalThis.history.pushState(null, "", "/items/7?tab=info");
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("createClientPageRenderer", () => {
  it("shows loading, then renders load props with params, locale and pathname", async () => {
    let resolveLoad!: (value: { name: string }) => void;
    const seen: unknown[] = [];
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: (props: Record<string, unknown>) => (
          <main>
            {props.name as string} {(props.params as { id: string }).id} {props.locale as string}{" "}
            {props.pathname as string}
          </main>
        ),
        page: {
          load: async (context: {
            searchParams: URLSearchParams;
            signal: AbortSignal;
          }): Promise<{ name: string }> => {
            seen.push(context.searchParams.get("tab"), context.signal.aborted);
            return new Promise((resolve) => {
              resolveLoad = resolve;
            });
          },
          loading: () => <p>loading item</p>,
          meta: (props: { name: string }) => ({ description: `about ${props.name}` }),
          title: (props: { name: string }) => `Item ${props.name}`,
        },
      }),
      root,
    });
    const shown = renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7?tab=info" });
    await flush();
    expect(root.textContent).toContain("loading item");
    expect(root.getAttribute("aria-busy")).toBe("true");
    resolveLoad({ name: "Lamp" });
    await shown;
    expect(seen).toEqual(["info", false]);
    expect(root.textContent).toContain("Lamp 7 en /items/7");
    expect(root.hasAttribute("aria-busy")).toBe(false);
    expect(document.title).toBe("Item Lamp");
    expect(document.head.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(
      "about Lamp",
    );
    expect(document.head.querySelector('meta[property="og:title"]')?.getAttribute("content")).toBe(
      "Item Lamp",
    );
    expect(
      document.head.querySelector('meta[property="og:description"]')?.getAttribute("content"),
    ).toBe("about Lamp");
  });

  it("renders a page without load and clears stale head tags", async () => {
    document.head.innerHTML =
      '<title>Old</title><meta name="description" content="old"><meta property="og:image" content="/old.png">';
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>plain</main>,
        page: { title: "Plain" },
      }),
      root,
    });
    await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("plain");
    expect(document.title).toBe("Plain");
    expect(document.head.querySelector('meta[name="description"]')).toBeNull();
    expect(document.head.querySelector('meta[property="og:image"]')).toBeNull();
  });

  it("uses the default title and object meta with a valid image", async () => {
    document.head.innerHTML = '<title>Shell</title><meta name="description" content="stale">';
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>plain</main>,
        page: { meta: { description: "d", image: "https://example.com/i.png" } },
      }),
      root,
    });
    await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
    await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(document.title).toBe("App");
    expect(document.head.querySelector('meta[property="og:image"]')?.getAttribute("content")).toBe(
      "https://example.com/i.png",
    );
    const second = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>plain</main>,
        page: { meta: { description: undefined, image: "relative.png" } },
      }),
      root,
    });
    await second.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(document.head.querySelector('meta[property="og:image"]')).toBeNull();
  });

  it("renders the declared error and retries the load", async () => {
    let attempts = 0;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>recovered</main>,
        page: {
          error: (props: { error: unknown; retry(): void }) => (
            <div>
              <p>failed: {(props.error as Error).message}</p>
              <button
                onClick={() => {
                  props.retry();
                }}
                type="button"
              >
                again
              </button>
            </div>
          ),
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
    expect(root.textContent).toContain("failed: offline");
    root.querySelector("button")?.click();
    await flush();
    expect(root.textContent).toContain("recovered");
    expect(attempts).toBe(2);
  });
});

describe("createClientPageRenderer errors", () => {
  it("renders the default error for a failed chunk import and retries with a fresh URL", async () => {
    const sources: string[] = [];
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async (src: string) => {
        sources.push(src);
        if (sources.length === 1) {
          throw new Error("chunk gone");
        }
        return { default: () => <main>back</main> };
      },
      root,
    });
    await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.querySelector('[role="alert"]')?.textContent).toContain(
      "This page could not be loaded.",
    );
    root.querySelector("button")?.click();
    await flush();
    expect(sources).toEqual(["/assets/pages/item.js", "/assets/pages/item.js?retry=1"]);
    expect(root.textContent).toContain("back");
  });

  it("falls back to the default error when the declared error component throws", async () => {
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>never</main>,
        page: {
          error: () => {
            throw new Error("error page broke");
          },
          load: () => {
            throw new Error("load broke");
          },
        },
      }),
      root,
    });
    await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("rejects malformed page modules through the error state", async () => {
    await sequentially([{}, { default: 42 }, null], async (mod) => {
      const renderer = createClientPageRenderer({
        defaultTitle: "App",
        importModule: async () => mod,
        root,
      });
      await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
      expect(root.querySelector('[role="alert"]')).not.toBeNull();
    });
  });

  it("keeps going when the loading component throws", async () => {
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>done</main>,
        page: {
          load: () => ({}),
          loading: () => {
            throw new Error("loading broke");
          },
        },
      }),
      root,
    });
    await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("done");
  });

  it("hands redirect outcomes to the caller and renders notFound in place", async () => {
    const onRedirect = vi.fn();
    const redirecting = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>never</main>,
        page: { load: () => redirect("/login") },
      }),
      root,
    });
    await redirecting.show(match(), { onRedirect, url: "/items/7" });
    expect(onRedirect).toHaveBeenCalledWith("/login");
    const missing = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>never</main>,
        page: { load: () => notFound() },
      }),
      root,
    });
    await missing.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("Not found.");
    expect(document.title).toBe("App");
  });
});
