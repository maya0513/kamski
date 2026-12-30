// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createClientPageRenderer } from "./client/spa.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";
import { itemMatch, resetClientRoot, setupClientRoot } from "./client.test-helpers.tsx";

let root: HTMLDivElement;

beforeEach(() => {
  root = setupClientRoot("/items/7");
});

afterEach(resetClientRoot);

describe("createClientPageRenderer render count", () => {
  it("renders a prefetched page without load in one render", async () => {
    let loadingRenders = 0;
    let pageRenders = 0;
    let imports = 0;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => {
        imports += 1;
        return {
          default: () => {
            pageRenders += 1;
            return <main>item</main>;
          },
          page: {
            loading: () => {
              loadingRenders += 1;
              return <p>loading item</p>;
            },
          },
        };
      },
      root,
    });
    renderer.prefetch(itemMatch(), "/app/items/7", 30_000);
    await flush();
    const shown = renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).not.toContain("Loading");
    await shown;
    expect(imports).toBe(1);
    expect(loadingRenders).toBe(0);
    expect(pageRenders).toBe(1);
    expect(root.textContent).toContain("item");
  });

  it("shows the declared loading state directly for a cached module with load", async () => {
    let resolveLoad!: (value: Record<string, never>) => void;
    let loads = 0;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>item</main>,
        page: {
          load: async (): Promise<Record<string, never>> => {
            loads += 1;
            if (loads === 1) {
              return {};
            }
            return new Promise((resolve) => {
              resolveLoad = resolve;
            });
          },
          loading: () => <p>loading item</p>,
        },
      }),
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("item");
    const shown = renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    await flush();
    expect(root.textContent).toContain("loading item");
    expect(root.textContent).not.toContain("Loading");
    resolveLoad({});
    await shown;
    expect(root.textContent).toContain("item");
  });

  it("keeps the shell loading state on the initial show", async () => {
    root.innerHTML = "<p>shell loading</p>";
    let loadingRenders = 0;
    let resolveLoad!: (value: Record<string, never>) => void;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>item</main>,
        page: {
          load: async (): Promise<Record<string, never>> =>
            new Promise((resolve) => {
              resolveLoad = resolve;
            }),
          loading: () => {
            loadingRenders += 1;
            return <p>loading item</p>;
          },
        },
      }),
      root,
    });
    const shown = renderer.show(itemMatch(), {
      initial: true,
      onRedirect: vi.fn(),
      url: "/items/7",
    });
    await flush();
    expect(root.textContent).toContain("shell loading");
    expect(loadingRenders).toBe(0);
    resolveLoad({});
    await shown;
    expect(root.textContent).toContain("item");
  });

  it("imports again after a failed prefetch", async () => {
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
    renderer.prefetch(itemMatch(), "/app/items/7", 30_000);
    await flush();
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(sources).toEqual(["/assets/pages/item.js", "/assets/pages/item.js"]);
    expect(root.textContent).toContain("back");
  });

  it("imports again after a malformed module", async () => {
    let imports = 0;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => {
        imports += 1;
        return imports === 1 ? {} : { default: () => <main>fixed</main> };
      },
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    const reshown = renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("Loading");
    await reshown;
    expect(imports).toBe(2);
    expect(root.textContent).toContain("fixed");
  });
});

describe("createClientPageRenderer loading states", () => {
  it("shows standard loading while the chunk loads, then declared loading while load runs", async () => {
    let resolveImport!: (value: unknown) => void;
    let resolveLoad!: (value: Record<string, never>) => void;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () =>
        new Promise((resolve) => {
          resolveImport = resolve;
        }),
      root,
    });
    const shown = renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("Loading");
    expect(root.textContent).not.toContain("loading item");
    await flush();
    expect(root.textContent).toContain("Loading");
    resolveImport({
      default: () => <main>item</main>,
      page: {
        load: async (): Promise<Record<string, never>> =>
          new Promise((resolve) => {
            resolveLoad = resolve;
          }),
        loading: () => <p>loading item</p>,
      },
    });
    await flush();
    expect(root.textContent).toContain("loading item");
    expect(root.textContent).not.toContain("Loading");
    resolveLoad({});
    await shown;
    expect(root.textContent).toContain("item");
  });

  it("keeps the standard loading node while a module without declared loading loads", async () => {
    let resolveLoad!: (value: Record<string, never>) => void;
    let loadingMessageReads = 0;
    const enMessages: Record<string, string> = {};
    Object.defineProperty(enMessages, "loading", {
      get: (): string => {
        loadingMessageReads += 1;
        return "Loading\u2026";
      },
    });
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      pageMessages: { defaultLocale: "en", messages: { en: enMessages } },
      importModule: async () => ({
        default: () => <main>item</main>,
        page: {
          load: async (): Promise<Record<string, never>> =>
            new Promise((resolve) => {
              resolveLoad = resolve;
            }),
        },
      }),
      root,
    });
    const shown = renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    const loadingNode = root.firstChild;
    expect(root.textContent).toContain("Loading");
    expect(loadingMessageReads).toBe(1);
    await flush();
    expect(root.firstChild).toBe(loadingNode);
    expect(loadingMessageReads).toBe(1);
    resolveLoad({});
    await shown;
    expect(root.textContent).toContain("item");
  });

  it("shows declared loading on an initial show with an empty root", async () => {
    let resolveLoad!: (value: Record<string, never>) => void;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>item</main>,
        page: {
          load: async (): Promise<Record<string, never>> =>
            new Promise((resolve) => {
              resolveLoad = resolve;
            }),
          loading: () => <p>loading item</p>,
        },
      }),
      root,
    });
    const shown = renderer.show(itemMatch(), {
      initial: true,
      onRedirect: vi.fn(),
      url: "/items/7",
    });
    await flush();
    expect(root.textContent).toContain("loading item");
    resolveLoad({});
    await shown;
  });

  it("does not focus the heading unless focus is declared", async () => {
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => (
          <main>
            <h1>item</h1>
          </main>
        ),
      }),
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(document.activeElement).not.toBe(root.querySelector("h1"));
  });
});

describe("createClientPageRenderer retries", () => {
  it("keeps the module when load fails", async () => {
    let imports = 0;
    let loads = 0;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => {
        imports += 1;
        return {
          default: () => <main>item</main>,
          page: {
            load: async (): Promise<Record<string, never>> => {
              loads += 1;
              if (loads === 1) {
                throw new Error("load failed");
              }
              return {};
            },
          },
        };
      },
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.querySelector('[role="alert"]')).not.toBeNull();
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(imports).toBe(1);
    expect(root.textContent).toContain("item");
  });

  it("shows the standard loading state while retrying an initial failure", async () => {
    root.innerHTML = "<p>shell loading</p>";
    let imports = 0;
    let resolveImport!: (value: unknown) => void;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => {
        imports += 1;
        if (imports === 1) {
          throw new Error("chunk gone");
        }
        return new Promise((resolve) => {
          resolveImport = resolve;
        });
      },
      root,
    });
    await renderer.show(itemMatch(), {
      initial: true,
      onRedirect: vi.fn(),
      url: "/items/7",
    });
    const retry = root.querySelector("button");
    expect(retry).not.toBeNull();
    retry?.click();
    await flush();
    expect(root.textContent).toContain("Loading");
    expect(root.querySelector('[role="alert"]')).toBeNull();
    resolveImport({ default: () => <main>back</main> });
    await flush();
    expect(root.textContent).toContain("back");
  });

  it("shows the standard loading state immediately when retrying a load failure", async () => {
    let loads = 0;
    let resolveLoad!: (value: Record<string, never>) => void;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>item</main>,
        page: {
          load: async (): Promise<Record<string, never>> => {
            loads += 1;
            if (loads === 1) {
              throw new Error("load failed");
            }
            return new Promise((resolve) => {
              resolveLoad = resolve;
            });
          },
        },
      }),
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    const retry = root.querySelector("button");
    expect(retry).not.toBeNull();
    retry?.click();
    expect(root.textContent).toContain("Loading");
    expect(root.querySelector('[role="alert"]')).toBeNull();
    await flush();
    resolveLoad({});
    await flush();
    expect(root.textContent).toContain("item");
  });
});
