// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createClientPageRenderer } from "../src/client/spa.ts";
import type { ClientRouteMatch } from "../src/client/route-table.ts";

async function flush(rounds = 8): Promise<void> {
  if (rounds === 0) {
    return;
  }
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  await flush(rounds - 1);
}

beforeEach(() => {
  vi.spyOn(globalThis, "scrollTo").mockImplementation(() => undefined);
});

function query(selector: string): Element {
  const el = document.querySelector(selector);
  if (el === null) {
    throw new TypeError("missing element");
  }
  return el;
}

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function rendererMatch(src = "/assets/pages/item.js"): ClientRouteMatch {
  return {
    locale: "en",
    params: { id: "7" },
    pathname: "/app/items/7",
    route: {
      layout: "/app",
      navigation: "spa",
      pattern: "/app/items/[id]",
      render: "client",
      src,
    },
  };
}

describe("client page renderer head and errors", () => {
  it("syncs meta tags without rewriting an unchanged description", async () => {
    document.head.innerHTML =
      '<title>Shell</title><meta name="description" content="same"><meta property="og:title" content="old">';
    document.body.innerHTML = '<div id="root"></div>';
    const root = query("#root"),
      meta = query('meta[name="description"]'),
      set = vi.spyOn(meta, "setAttribute");
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>item</main>,
        page: { meta: { description: "same", image: "images/item.png" }, title: "Item" },
      }),
      root,
    });
    await renderer.show(rendererMatch(), { onRedirect: vi.fn(), url: "/app/items/7" });
    expect(set).not.toHaveBeenCalled();
    expect(document.querySelector('meta[property="og:image"]')).toBeNull();
    expect(document.querySelector('meta[property="og:title"]')?.getAttribute("content")).toBe(
      "Item",
    );
    const plain = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({ default: () => <main>plain</main> }),
      root,
    });
    await plain.show(rendererMatch(), { onRedirect: vi.fn(), url: "/app/items/7" });
    expect(document.querySelector('meta[property="og:title"]')).toBeNull();
    expect(document.querySelector('meta[name="description"]')).toBeNull();
    const imaged = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>imaged</main>,
        page: { meta: { description: "new", image: "http://example.com/i.png" }, title: "I" },
      }),
      root,
    });
    await imaged.show(rendererMatch(), { onRedirect: vi.fn(), url: "/app/items/7" });
    expect(document.querySelector('meta[name="description"]')?.getAttribute("content")).toBe("new");
    expect(document.querySelector('meta[property="og:image"]')?.getAttribute("content")).toBe(
      "http://example.com/i.png",
    );
  });

  it("reports title and meta declaration errors to the error component", async () => {
    const cases: [unknown, string][] = [
      [{ title: () => 42 }, "page /app/items/7 title function must return a string"],
      [{ meta: () => null }, "page /app/items/[id]: meta must be an object"],
      [{ meta: () => [] }, "page /app/items/[id]: meta must be an object"],
      [{ meta: () => "x" }, "page /app/items/[id]: meta must be an object"],
      [{ meta: { extra: "x" } }, 'page /app/items/[id]: unknown meta field "extra"'],
      [{ meta: { description: 42 } }, "page /app/items/[id]: meta.description must be a string"],
    ];
    await Promise.all(
      cases.map(async ([page, message]) => {
        const root = document.createElement("div");
        document.body.append(root);
        const renderer = createClientPageRenderer({
          defaultTitle: "App",
          importModule: async () => ({
            default: () => <main>item</main>,
            page: {
              ...(page as Record<string, unknown>),
              error: (props: Record<string, unknown>) => <p>{(props.error as Error).message}</p>,
            },
          }),
          root,
        });
        await renderer.show(rendererMatch(), { onRedirect: vi.fn(), url: "/app/items/7" });
        expect(root.textContent).toContain(message);
      }),
    );
  });
});

describe("client page renderer loading and retry", () => {
  it("createClientPageRenderer clears stale content while loading and offers a working retry", async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const root = query("#root");
    let release: ((value: unknown) => void) | undefined;
    const pending = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>item</main>,
        page: {
          load: async () =>
            new Promise((resolve) => {
              release = resolve;
            }),
        },
      }),
      root,
    });
    const initial = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({ default: () => <main>stale</main> }),
      root,
    });
    await initial.show(rendererMatch(), { onRedirect: vi.fn(), url: "/app/items/7" });
    expect(root.textContent).toContain("stale");
    const shown = pending.show(rendererMatch(), { onRedirect: vi.fn(), url: "/app/items/7" });
    await flush();
    expect(root.textContent).toBe("Loading…");
    release?.({});
    await shown;
    await initial.show(rendererMatch(), { onRedirect: vi.fn(), url: "/app/items/7" });
    let releaseSecond: ((value: unknown) => void) | undefined;
    const throwing = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>item</main>,
        page: {
          load: async () =>
            new Promise((resolve) => {
              releaseSecond = resolve;
            }),
          loading: () => {
            throw new Error("loading failed");
          },
        },
      }),
      root,
    });
    const shownSecond = throwing.show(rendererMatch(), {
      onRedirect: vi.fn(),
      url: "/app/items/7",
    });
    await flush();
    expect(root.textContent).toBe("Loading…");
    releaseSecond?.({});
    await shownSecond;
    const srcs: string[] = [];
    const failing = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async (src: string) => {
        srcs.push(src);
        if (!src.includes("retry")) {
          throw new Error("boom");
        }
        return { default: () => <main>recovered</main> };
      },
      root,
    });
    await failing.show(rendererMatch(), { onRedirect: vi.fn(), url: "/app/items/7" });
    const button = query("button");
    if (!(button instanceof HTMLButtonElement)) {
      throw new TypeError("button missing");
    }
    expect(button.textContent).toBe("Retry");
    expect(button.type).toBe("button");
    button.click();
    await flush();
    expect(srcs).toEqual(["/assets/pages/item.js", "/assets/pages/item.js?retry=1"]);
    expect(root.textContent).toContain("recovered");
  });

  it("keeps aria-busy while a newer show is pending", async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const root = query("#root"),
      releases: ((value: unknown) => void)[] = [];
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>item</main>,
        page: {
          load: async () =>
            new Promise((resolve) => {
              releases.push(resolve);
            }),
        },
      }),
      root,
    });
    const first = renderer.show(rendererMatch(), { onRedirect: vi.fn(), url: "/app/items/7" });
    await flush();
    const second = renderer.show(rendererMatch(), { onRedirect: vi.fn(), url: "/app/items/7" });
    await flush();
    releases[0]?.({});
    await first;
    expect(root.getAttribute("aria-busy")).toBe("true");
    releases[1]?.({});
    await second;
    expect(root.getAttribute("aria-busy")).toBeNull();
  });

  it("createClientPageRenderer imports a client page module by default", async () => {
    document.body.innerHTML = '<div id="root"></div>';
    const root = query("#root"),
      source =
        "export default function Page() { return null; } export const page = { title: 'Data' };",
      src = `data:text/javascript,${encodeURIComponent(source)}`;
    const renderer = createClientPageRenderer({ defaultTitle: "App", root });
    await renderer.show(rendererMatch(src), { onRedirect: vi.fn(), url: "/app/items/7" });
    expect(document.title).toBe("Data");
  });
});
