// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createClientPageRenderer } from "./client/spa.ts";
import { defineCacheTag } from "@kamski-js/core";
import { withCacheTags } from "./routing/load.ts";
import { flush, sequentially } from "../../../scripts/test-helpers/async-helpers.ts";
import { itemMatch, resetClientRoot, setupClientRoot } from "./client.test-helpers.tsx";

let root: HTMLDivElement;

beforeEach(() => {
  root = setupClientRoot("/items/7?tab=info");
});

afterEach(resetClientRoot);

describe("createClientPageRenderer outcomes", () => {
  it("treats cache-tagged and malformed head declarations as load errors", async () => {
    const cases = [
      { load: () => withCacheTags({}, [defineCacheTag("items")]) },
      { load: () => ({}), title: () => 42 },
      { load: () => ({}), meta: () => "nope" },
      { load: () => ({}), meta: () => ({ og: "x" }) },
      { load: () => ({}), meta: () => ({ description: 3 }) },
      { load: () => ({ params: {} }) },
    ];
    await sequentially(cases, async (page) => {
      const renderer = createClientPageRenderer({
        defaultTitle: "App",
        importModule: async () => ({ default: () => <main>never</main>, page }),
        root,
      });
      await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
      expect(root.querySelector('[role="alert"]')).not.toBeNull();
    });
  });

  it("ignores a stale load after a newer navigation and aborts its signal", async () => {
    let resolveSlow!: (value: { name: string }) => void;
    let slowSignal: AbortSignal | undefined;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async (src: string) =>
        src.includes("slow")
          ? {
              default: () => <main>slow</main>,
              page: {
                load: async (context: { signal: AbortSignal }) => {
                  slowSignal = context.signal;
                  return new Promise((resolve) => {
                    resolveSlow = resolve;
                  });
                },
              },
            }
          : { default: () => <main>fast</main> },
      root,
    });
    const slow = itemMatch("/slow", {});
    slow.route = { ...slow.route, src: "/assets/pages/slow.js" };
    const slowShown = renderer.show(slow, { onRedirect: vi.fn(), url: "/slow" });
    await flush();
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("fast");
    expect(slowSignal?.aborted).toBe(true);
    resolveSlow({ name: "late" });
    await slowShown;
    expect(root.textContent).toContain("fast");
  });

  it("ignores a stale chunk import after a newer navigation", async () => {
    let resolveImport!: (value: unknown) => void;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async (src: string) =>
        src.includes("slow")
          ? new Promise((resolve) => {
              resolveImport = resolve;
            })
          : { default: () => <main>fast</main> },
      root,
    });
    const slow = itemMatch("/slow", {});
    slow.route = { ...slow.route, src: "/assets/pages/slow.js" };
    const slowShown = renderer.show(slow, { onRedirect: vi.fn(), url: "/slow" });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    resolveImport({ default: () => <main>slow</main> });
    await slowShown;
    expect(root.textContent).toContain("fast");
  });

  it("prefetches a chunk once and allows another prefetch after a failure", async () => {
    const sources: string[] = [];
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async (src: string) => {
        sources.push(src);
        if (sources.length === 1) {
          throw new Error("offline");
        }
        return { default: () => <main>x</main> };
      },
      root,
    });
    renderer.prefetch(itemMatch(), "/app/items/7", 30_000);
    renderer.prefetch(itemMatch(), "/app/items/7", 30_000);
    await flush();
    renderer.prefetch(itemMatch(), "/app/items/7", 30_000);
    await flush();
    renderer.prefetch(itemMatch(), "/app/items/7", 30_000);
    expect(sources).toEqual(["/assets/pages/item.js", "/assets/pages/item.js"]);
  });
});

describe("createClientPageRenderer staleness", () => {
  it("imports the chunk with the platform dynamic import by default", async () => {
    const renderer = createClientPageRenderer({ defaultTitle: "App", root });
    const dataMatch = itemMatch("/data", {});
    dataMatch.route = {
      ...dataMatch.route,
      src: "data:text/javascript,export default () => null",
    };
    await renderer.show(dataMatch, { onRedirect: vi.fn(), url: "/data" });
    expect(root.querySelector('[role="alert"]')).toBeNull();
  });

  it("ignores a stale load failure after a newer navigation", async () => {
    let rejectSlow!: (error: Error) => void;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async (src: string) =>
        src.includes("slow")
          ? {
              default: () => <main>slow</main>,
              page: {
                load: async () =>
                  new Promise((_resolve, reject) => {
                    rejectSlow = reject;
                  }),
              },
            }
          : { default: () => <main>fast</main> },
      root,
    });
    const slow = itemMatch("/slow", {});
    slow.route = { ...slow.route, src: "/assets/pages/slow.js" };
    const slowShown = renderer.show(slow, { onRedirect: vi.fn(), url: "/slow" });
    await flush();
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    rejectSlow(new Error("late failure"));
    await slowShown;
    expect(root.textContent).toContain("fast");
  });

  it("logs a retry that cannot start", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => {
        throw new Error("chunk gone");
      },
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    root.setAttribute = () => {
      throw new Error("root gone");
    };
    root.querySelector("button")?.click();
    await flush();
    expect(log).toHaveBeenCalled();
  });

  it("dispose clears the root and aborts the pending load", async () => {
    let signal: AbortSignal | undefined;
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => <main>never</main>,
        page: {
          load: async (context: { signal: AbortSignal }) => {
            ({ signal } = context);
            return new Promise(() => {});
          },
        },
      }),
      root,
    });
    const shown = renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    await flush();
    renderer.dispose();
    expect(signal?.aborted).toBe(true);
    expect(root.textContent).toBe("");
    await Promise.race([shown, flush()]);
  });

  it("createClientPageRenderer imports a client page module by default", async () => {
    const source =
        "export default function Page() { return null; } export const page = { title: 'Data' };",
      src = `data:text/javascript,${encodeURIComponent(source)}`,
      renderer = createClientPageRenderer({ defaultTitle: "App", root }),
      dataMatch = itemMatch();
    dataMatch.route = { ...dataMatch.route, src };
    await renderer.show(dataMatch, { onRedirect: vi.fn(), url: "/items/7" });
    expect(document.title).toBe("Data");
  });
});
