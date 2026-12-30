// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createApiClient } from "./client/api-client.ts";
import { installClientNavigation } from "./client/navigation.ts";
import type { ClientRoute } from "./routing/navigation.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";
import { clickLink } from "./client.test-helpers.tsx";

const declared = { freshFor: "30s", on: "intent" } as const;
const routes: ClientRoute[] = [
  { layout: "/", navigation: "swap", pattern: "/", render: "static" },
  { layout: "/", navigation: "swap", pattern: "/guide", prefetch: declared, render: "static" },
  {
    layout: "/app",
    navigation: "spa",
    pattern: "/app/items",
    render: "client",
    src: "/assets/pages/items.js",
  },
  {
    layout: "/app",
    navigation: "spa",
    pattern: "/app/items/[id]",
    prefetch: declared,
    render: "client",
    src: "/assets/pages/item.js",
  },
];

const page = (body: string): string =>
  `<!doctype html><html lang="en"><head><title>Guide</title></head><body>${body}</body></html>`;

function intent(href: string, type = "pointerover"): void {
  document.querySelector(`a[href="${href}"]`)?.dispatchEvent(new Event(type, { bubbles: true }));
}

function setupSwap(headers: Record<string, string> = {}) {
  document.head.innerHTML = "<title>Home</title>";
  document.body.innerHTML = '<main>home</main><a href="/guide">guide</a>';
  globalThis.history.pushState(null, "", "/");
  const fetchMock = vi.fn(async (): Promise<Response> => {
    await Promise.resolve();
    const responseHeaders = new Headers({ "content-type": "text/html", ...headers });
    if (headers["set-cookie"] !== undefined) {
      Object.defineProperty(responseHeaders, "getSetCookie", {
        value: () => [headers["set-cookie"]],
      });
    }
    const fake = {
      headers: responseHeaders,
      ok: true,
      status: 200,
      text: async (): Promise<string> => page("<main>guide body</main>"),
      url: "",
    };
    return fake as unknown as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  const uninstall = installClientNavigation({ fallback: vi.fn(), lang: "en", routes });
  return { fetchMock, uninstall };
}

beforeEach(() => {
  vi.spyOn(globalThis, "scrollTo").mockImplementation(() => undefined);
  document.cookie = "kamski_csrf=token-a; path=/";
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("swap prefetch", () => {
  it("fetches on intent and reuses the retained page at navigation", async () => {
    const { fetchMock, uninstall } = setupSwap();
    intent("/guide");
    intent("/guide", "focusin");
    await flush(6);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("home");
    expect(clickLink("/guide").defaultPrevented).toBe(true);
    await flush(8);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(document.body.textContent).toContain("guide body");
    uninstall();
  });

  it.each([
    ["no-store", { "cache-control": "no-store" }],
    ["private", { "cache-control": "private, max-age=60" }],
    ["Set-Cookie", { "set-cookie": "session=abc; Path=/" }],
  ])("never retains a %s response", async (_name, headers) => {
    const { fetchMock, uninstall } = setupSwap(headers);
    intent("/guide", "touchstart");
    await flush(6);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    clickLink("/guide");
    await flush(8);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    uninstall();
  });

  it("discards retained pages when a declared mutation settles", async () => {
    const { fetchMock, uninstall } = setupSwap();
    intent("/guide");
    await flush(6);
    const client = createApiClient([{ key: "POST /api/save", method: "POST", path: "/api/save" }], {
      fetch: async () => {
        await Promise.resolve();
        return Response.json({}, { status: 200 });
      },
    }) as { request(key: string): Promise<unknown> };
    await client.request("POST /api/save");
    clickLink("/guide");
    await flush(8);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    uninstall();
  });

  it("discards retained pages when the auth cookie changes", async () => {
    const { fetchMock, uninstall } = setupSwap();
    intent("/guide");
    await flush(6);
    document.cookie = "kamski_csrf=token-b; path=/";
    clickLink("/guide");
    await flush(8);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    uninstall();
  });

  it("does not prefetch through a custom fetchHtml whose headers are unobservable", async () => {
    document.head.innerHTML = "<title>Home</title>";
    document.body.innerHTML = '<main>home</main><a href="/guide">guide</a>';
    globalThis.history.pushState(null, "", "/");
    const fetchHtml = vi.fn(async (url: string): Promise<string> => {
      await Promise.resolve();
      return page(`<main>fetched ${url}</main>`);
    });
    const uninstall = installClientNavigation({
      fallback: vi.fn(),
      fetchHtml,
      lang: "en",
      routes,
    });
    intent("/guide");
    await flush(6);
    expect(fetchHtml).not.toHaveBeenCalled();
    clickLink("/guide");
    await flush(8);
    expect(fetchHtml).toHaveBeenCalledTimes(1);
    uninstall();
  });
});

function setupSpa(load: () => Promise<Record<string, unknown>>) {
  document.head.innerHTML = "<title>Shell</title>";
  document.body.innerHTML = '<div data-kamski-client-root=""></div><a href="/app/items/7">item</a>';
  globalThis.history.pushState(null, "", "/app/items");
  const uninstall = installClientNavigation({
    fallback: vi.fn(),
    importModule: async (src: string) => {
      await Promise.resolve();
      return src.endsWith("item.js")
        ? {
            default: (props: Record<string, unknown>) => <main>{String(props.label)}</main>,
            page: { load, title: "Item" },
          }
        : { default: () => <main>items</main>, page: { title: "Items" } };
    },
    lang: "en",
    routes,
    title: "App",
  });
  return { uninstall };
}

describe("spa prefetch", () => {
  it("runs load on intent and reuses its props at navigation", async () => {
    let loads = 0;
    const { uninstall } = setupSpa(async () => {
      loads += 1;
      await Promise.resolve();
      return { label: `item ${loads}` };
    });
    await flush(6);
    intent("/app/items/7");
    await flush(6);
    expect(loads).toBe(1);
    expect(document.body.textContent).not.toContain("item 1");
    clickLink("/app/items/7");
    await flush(6);
    expect(loads).toBe(1);
    expect(document.body.textContent).toContain("item 1");
    uninstall();
  });

  it("does not retain props when load read a private response", async () => {
    let loads = 0;
    const client = createApiClient([{ key: "GET /api/me", method: "GET", path: "/api/me" }], {
      fetch: async () => {
        await Promise.resolve();
        return Response.json({}, { headers: { "cache-control": "private" }, status: 200 });
      },
    }) as { request(key: string): Promise<unknown> };
    const { uninstall } = setupSpa(async () => {
      loads += 1;
      await client.request("GET /api/me");
      return { label: `item ${loads}` };
    });
    await flush(6);
    intent("/app/items/7");
    await flush(6);
    expect(loads).toBe(1);
    clickLink("/app/items/7");
    await flush(6);
    expect(loads).toBe(2);
    expect(document.body.textContent).toContain("item 2");
    uninstall();
  });
});
