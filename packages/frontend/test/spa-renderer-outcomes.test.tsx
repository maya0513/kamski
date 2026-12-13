// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ClientRouteMatch } from "../src/client/route-table.ts";
import { createClientPageRenderer } from "../src/client/spa.ts";
import { withCacheTags } from "../src/routing/load.ts";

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

describe("createClientPageRenderer outcomes", () => {
  it("treats cache-tagged and malformed head declarations as load errors", async () => {
    const cases = [
      { load: () => withCacheTags({}, ["items"]) },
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
      await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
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
    const slow = match("/slow", {});
    slow.route = { ...slow.route, src: "/assets/pages/slow.js" };
    const slowShown = renderer.show(slow, { onRedirect: vi.fn(), url: "/slow" });
    await flush();
    await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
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
    const slow = match("/slow", {});
    slow.route = { ...slow.route, src: "/assets/pages/slow.js" };
    const slowShown = renderer.show(slow, { onRedirect: vi.fn(), url: "/slow" });
    await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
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
    renderer.prefetch(match());
    renderer.prefetch(match());
    await flush();
    renderer.prefetch(match());
    await flush();
    renderer.prefetch(match());
    expect(sources).toEqual(["/assets/pages/item.js", "/assets/pages/item.js"]);
  });
});

describe("createClientPageRenderer staleness", () => {
  it("imports the chunk with the platform dynamic import by default", async () => {
    const renderer = createClientPageRenderer({ defaultTitle: "App", root });
    const dataMatch = match("/data", {});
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
    const slow = match("/slow", {});
    slow.route = { ...slow.route, src: "/assets/pages/slow.js" };
    const slowShown = renderer.show(slow, { onRedirect: vi.fn(), url: "/slow" });
    await flush();
    await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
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
    await renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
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
    const shown = renderer.show(match(), { onRedirect: vi.fn(), url: "/items/7" });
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
      dataMatch = match();
    dataMatch.route = { ...dataMatch.route, src };
    await renderer.show(dataMatch, { onRedirect: vi.fn(), url: "/items/7" });
    expect(document.title).toBe("Data");
  });
});
