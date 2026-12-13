// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { installClientNavigation } from "../src/client/navigation.ts";

const nextHtml = [
  "<!doctype html><html><head><title>Next</title></head><body>",
  "<main>next page</main>",
  '<script src="/assets/client.js"></script>',
  '<script type="application/json" data-kamski-payload>[]</script>',
  "</body></html>",
].join("");

function setupLink(href: string, extra = ""): HTMLAnchorElement {
  document.body.innerHTML = `<main>current</main><a href="${href}"${extra}>go</a>`;
  const anchor = document.querySelector("a");
  if (!(anchor instanceof HTMLAnchorElement)) {
    throw new TypeError("anchor missing");
  }
  return anchor;
}

function click(el: Element, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent("click", { bubbles: true, cancelable: true, ...init });
  el.dispatchEvent(event);
  return event;
}

async function flush(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function spies(html: string = nextHtml) {
  return {
    fallback: vi.fn(),
    fetchHtml: vi.fn(async (): Promise<string> => {
      await Promise.resolve();
      return html;
    }),
    remount: vi.fn(),
  };
}

function preventDefault(event: Event): void {
  event.preventDefault();
}

function installGuarded(parts: ReturnType<typeof spies>): () => void {
  const uninstall = installClientNavigation(parts);
  document.addEventListener("click", preventDefault);
  return (): void => {
    document.removeEventListener("click", preventDefault);
    uninstall();
  };
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("installClientNavigation", () => {
  beforeEach(() => {
    globalThis.history.pushState(null, "", "/");
    document.title = "Start";
  });

  it("swaps the body, updates title and history, and remounts", async () => {
    const anchor = setupLink("/next?x=1#frag"),
      parts = spies(),
      uninstall = installClientNavigation(parts);
    const event = click(anchor);
    expect(event.defaultPrevented).toBe(true);
    await flush();
    expect(parts.fetchHtml).toHaveBeenCalledWith("/next?x=1#frag");
    expect(document.title).toBe("Next");
    expect(document.body.querySelector("main")?.textContent).toBe("next page");
    expect(document.body.querySelector("script[src]")).toBeNull();
    expect(document.body.querySelector("script[data-kamski-payload]")).not.toBeNull();
    expect(globalThis.location.pathname).toBe("/next");
    expect(globalThis.location.search).toBe("?x=1");
    expect(parts.remount).toHaveBeenCalledWith("/next?x=1#frag");
    expect(parts.fallback).not.toHaveBeenCalled();
    uninstall();
  });

  it("navigates on popstate without pushing a new entry", async () => {
    setupLink("/unused");
    const parts = spies(),
      uninstall = installClientNavigation(parts);
    globalThis.history.pushState(null, "", "/target");
    globalThis.dispatchEvent(new PopStateEvent("popstate"));
    await flush();
    expect(parts.fetchHtml).toHaveBeenCalledWith("/target");
    expect(document.body.querySelector("main")?.textContent).toBe("next page");
    expect(globalThis.location.pathname).toBe("/target");
    uninstall();
  });

  it("does not push a history entry for popstate navigation", async () => {
    setupLink("/unused");
    const parts = spies(),
      uninstall = installClientNavigation(parts);
    const pushSpy = vi.spyOn(globalThis.history, "pushState");
    globalThis.history.pushState(null, "", "/target");
    pushSpy.mockClear();
    globalThis.dispatchEvent(new PopStateEvent("popstate"));
    await flush();
    expect(parts.fetchHtml).toHaveBeenCalledWith("/target");
    expect(pushSpy).not.toHaveBeenCalled();
    uninstall();
  });

  it("navigates when only the search part of the URL changes", async () => {
    globalThis.history.pushState(null, "", "/?a=1");
    const anchor = setupLink("/?a=2"),
      parts = spies(),
      uninstall = installClientNavigation(parts);
    click(anchor);
    await flush();
    expect(parts.fetchHtml).toHaveBeenCalledWith("/?a=2");
    uninstall();
  });

  it("stops handling popstate after uninstall", async () => {
    setupLink("/unused");
    const parts = spies(),
      uninstall = installClientNavigation(parts);
    uninstall();
    globalThis.history.pushState(null, "", "/target");
    globalThis.dispatchEvent(new PopStateEvent("popstate"));
    await flush();
    expect(parts.fetchHtml).not.toHaveBeenCalled();
  });

  it("falls back to a full navigation when fetching fails", async () => {
    const anchor = setupLink("/broken"),
      parts = spies();
    parts.fetchHtml.mockRejectedValue(new Error("offline"));
    const uninstall = installClientNavigation(parts);
    click(anchor);
    await flush();
    expect(parts.fallback).toHaveBeenCalledWith("/broken");
    expect(document.body.querySelector("main")?.textContent).toBe("current");
    uninstall();
  });

  it("leaves modified and non-left clicks to the browser", async () => {
    const anchor = setupLink("/next"),
      parts = spies(),
      uninstall = installGuarded(parts);
    click(anchor, { ctrlKey: true });
    click(anchor, { metaKey: true });
    click(anchor, { shiftKey: true });
    click(anchor, { altKey: true });
    click(anchor, { button: 2 });
    await flush();
    expect(parts.fetchHtml).not.toHaveBeenCalled();
    uninstall();
  });

  it("leaves prevented, non-anchor, and document clicks alone", async () => {
    const anchor = setupLink("/next"),
      parts = spies();
    document.addEventListener("click", preventDefault);
    const uninstall = installClientNavigation(parts);
    click(anchor);
    document.removeEventListener("click", preventDefault);
    const span = document.createElement("span");
    document.body.append(span);
    click(span);
    document.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flush();
    expect(parts.fetchHtml).not.toHaveBeenCalled();
    uninstall();
  });

  it("leaves download, other-target, cross-origin, and same-page links alone", async () => {
    const parts = spies(),
      uninstall = installGuarded(parts);
    click(setupLink("/next", " download"));
    click(setupLink("/next", ' target="_blank"'));
    click(setupLink("https://example.com/next"));
    click(setupLink("/"));
    click(setupLink("#section"));
    await flush();
    expect(parts.fetchHtml).not.toHaveBeenCalled();
    uninstall();
  });

  it("honors target=_self links", async () => {
    const anchor = setupLink("/next", ' target="_self"'),
      parts = spies(),
      uninstall = installClientNavigation(parts);
    click(anchor);
    await flush();
    expect(parts.fetchHtml).toHaveBeenCalledWith("/next");
    uninstall();
  });
});

describe("installClientNavigation sanitization", () => {
  beforeEach(() => {
    globalThis.history.pushState(null, "", "/");
    document.title = "Start";
  });

  it("strips adjacent dangerous attributes without skipping any", async () => {
    const anchor = setupLink("/next"),
      html = [
        "<!doctype html><html><head><title>Next</title></head><body>",
        '<main><a href="javascript:alert(1)" onclick="x()" onmouseover="y()" srcdoc="<p>x</p>">bad</a>',
        '<form action="data:text/html;base64,x"><button formaction="javascript:alert(2)">go</button></form>',
        '<img src="data:text/html;base64,x" alt="x"><a href="/safe">safe</a></main>',
        "</body></html>",
      ].join(""),
      parts = spies(html),
      uninstall = installClientNavigation(parts);
    click(anchor);
    await flush();
    const bad = document.body.querySelector("main a");
    expect(bad?.getAttribute("href")).toBeNull();
    expect(bad?.getAttribute("onclick")).toBeNull();
    expect(bad?.getAttribute("onmouseover")).toBeNull();
    expect(bad?.getAttribute("srcdoc")).toBeNull();
    expect(document.body.querySelector("form")?.getAttribute("action")).toBeNull();
    expect(document.body.querySelector("button")?.getAttribute("formaction")).toBeNull();
    expect(document.body.querySelector("img")?.getAttribute("src")).toBeNull();
    expect(document.body.querySelector('a[href="/safe"]')).not.toBeNull();
    uninstall();
  });
});

describe("installClientNavigation defaults", () => {
  beforeEach(() => {
    globalThis.history.pushState(null, "", "/");
    document.title = "Start";
  });

  it("uses the global fetch by default and falls back on a failure status", async () => {
    const anchor = setupLink("/next"),
      parts = spies();
    const fetchSpy = vi.fn(async (): Promise<Response> => {
      await Promise.resolve();
      return new Response(nextHtml, { headers: { "content-type": "text/html" }, status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const uninstall = installClientNavigation({
      fallback: parts.fallback,
      remount: parts.remount,
    });
    click(anchor);
    await flush();
    expect(document.body.querySelector("main")?.textContent).toBe("next page");
    fetchSpy.mockImplementation(async (): Promise<Response> => {
      await Promise.resolve();
      return new Response("no", { status: 404 });
    });
    click(setupLink("/missing"));
    await flush();
    expect(parts.fallback).toHaveBeenCalledWith("/missing");
    uninstall();
    vi.unstubAllGlobals();
  });

  it("sends the navigation header with the default fetch and scrolls to the top", async () => {
    const anchor = setupLink("/next"),
      parts = spies();
    const fetchSpy = vi.fn(async (): Promise<Response> => {
      await Promise.resolve();
      return new Response(nextHtml, { headers: { "content-type": "text/html" }, status: 200 });
    });
    vi.stubGlobal("fetch", fetchSpy);
    const scrollSpy = vi.spyOn(globalThis, "scrollTo").mockImplementation(() => undefined);
    const uninstall = installClientNavigation({
      fallback: parts.fallback,
      remount: parts.remount,
    });
    click(anchor);
    await flush();
    expect(fetchSpy).toHaveBeenCalledWith("/next", {
      headers: { "x-kamski-navigation": "1" },
    });
    expect(scrollSpy).toHaveBeenCalledWith(0, 0);
    uninstall();
    vi.unstubAllGlobals();
  });

  it("remounts with the default remount and falls back when an island is missing", async () => {
    const anchor = setupLink("/next"),
      parts = spies();
    const uninstall = installClientNavigation({
      fallback: parts.fallback,
      fetchHtml: parts.fetchHtml,
    });
    click(anchor);
    await flush();
    expect(parts.fallback).not.toHaveBeenCalled();
    const brokenHtml = [
      "<!doctype html><html><head><title>Broken</title></head><body>",
      "<main>no island element</main>",
      '<script type="application/json" data-kamski-payload>[{"id":0,"name":"Counter","src":"/x.js","trigger":"load","props":"{}"}]</script>',
      "</body></html>",
    ].join("");
    parts.fetchHtml.mockResolvedValue(brokenHtml);
    click(setupLink("/broken-island"));
    await vi.waitFor(() => {
      expect(parts.fallback).toHaveBeenCalledWith("/broken-island");
    });
    uninstall();
  });

  it("assigns the current location by default when navigation fails", async () => {
    const anchor = setupLink("/next"),
      realLocation = globalThis.location,
      assign = vi.fn(),
      parts = spies();
    parts.fetchHtml.mockRejectedValue(new Error("offline"));
    vi.stubGlobal("location", {
      assign,
      hash: "",
      origin: realLocation.origin,
      pathname: "/",
      search: "",
    });
    try {
      const uninstall = installClientNavigation({
        fetchHtml: parts.fetchHtml,
        remount: parts.remount,
      });
      click(anchor);
      await vi.waitFor(() => {
        expect(assign).toHaveBeenCalledWith("/next");
      });
      uninstall();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("leaves a trace on the console when the fallback itself throws", async () => {
    const anchor = setupLink("/next"),
      failure = new Error("assign broke"),
      parts = spies();
    parts.fetchHtml.mockRejectedValue(new Error("offline"));
    parts.fallback.mockImplementation((): void => {
      throw failure;
    });
    const consoleSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const uninstall = installClientNavigation(parts);
    click(anchor);
    await vi.waitFor(() => {
      expect(consoleSpy).toHaveBeenCalledWith(failure);
    });
    uninstall();
  });

  it("stops intercepting after uninstall", async () => {
    const anchor = setupLink("/next"),
      parts = spies(),
      uninstall = installClientNavigation(parts);
    uninstall();
    click(anchor);
    await flush();
    expect(parts.fetchHtml).not.toHaveBeenCalled();
  });
});

describe("client navigation language sync", () => {
  it("syncs the document language and hreflang links", async () => {
    document.head.innerHTML =
      '<title>Start</title><link rel="alternate" hreflang="en" href="https://example.com/">';
    document.documentElement.lang = "en";
    const anchor = setupLink("/ja/next");
    const html = [
      '<!doctype html><html lang="ja"><head><title>次</title>',
      '<link rel="alternate" hreflang="en" href="https://example.com/next">',
      '<link rel="alternate" hreflang="ja" href="https://example.com/ja/next">',
      "</head><body><main>次のページ</main></body></html>",
    ].join("");
    const parts = spies(html);
    const uninstall = installClientNavigation(parts);
    click(anchor);
    await flush();
    expect(document.documentElement.lang).toBe("ja");
    const links = [...document.querySelectorAll('link[rel="alternate"][hreflang]')].map((link) =>
      link.getAttribute("href"),
    );
    expect(links).toEqual(["https://example.com/next", "https://example.com/ja/next"]);
    uninstall();
  });
});

