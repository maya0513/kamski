import { mountIslands } from "./islands.ts";

export type NavigationFetchHtml = (url: string) => Promise<string>;
export type NavigationRemount = (url: string) => void;
export type NavigationFallback = (url: string) => void;

export interface ClientNavigationOptions {
  fetchHtml?: NavigationFetchHtml;
  remount?: NavigationRemount;
  fallback?: NavigationFallback;
}

function sanitizeDocument(doc: Document): void {
  for (const el of doc.querySelectorAll("script[src], iframe, object, embed, base")) {
    el.remove();
  }
  for (const el of doc.querySelectorAll("*")) {
    for (let i = el.attributes.length - 1; i >= 0; i -= 1) {
      const attr = el.attributes[i] as Attr,
        name = attr.name.toLowerCase();
      if (name.startsWith("on") || name === "srcdoc") {
        el.removeAttribute(attr.name);
      } else if (name === "href" || name === "src" || name === "action" || name === "formaction") {
        const value = attr.value.trim().toLowerCase();
        if (
          value.startsWith(`${String.fromCodePoint(106)}avascript:`) ||
          value.startsWith("data:text/html")
        ) {
          el.removeAttribute(attr.name);
        }
      }
    }
  }
}

export function installClientNavigation(options?: ClientNavigationOptions): () => void {
  const fetchHtml =
      options?.fetchHtml ??
      (async (url: string): Promise<string> => {
        const response = await globalThis.fetch(url, {
          headers: { "x-kamski-navigation": "1" },
        });
        if (!response.ok) {
          throw new Error(`navigation fetch failed: ${response.status}`);
        }
        const contentType = response.headers.get("content-type") ?? "";
        if (!contentType.toLowerCase().startsWith("text/html")) {
          throw new Error("navigation fetch did not return HTML");
        }
        const finalUrl = new URL(response.url || url, globalThis.location.href);
        if (finalUrl.origin !== globalThis.location.origin) {
          throw new Error("navigation fetch left the origin");
        }
        const text = await response.text();
        return text;
      }),
    fallback =
      options?.fallback ??
      ((url: string): void => {
        globalThis.location.assign(url);
      }),
    remount =
      options?.remount ??
      ((url: string): void => {
        mountIslands().then(undefined, () => {
          fallback(url);
        });
      });
  let generation = 0;
  const navigate = async (url: string, push: boolean): Promise<boolean> => {
    generation += 1;
    const mine = generation;
    try {
      const html = await fetchHtml(url);
      if (mine !== generation) {
        return true;
      }
      const doc = new DOMParser().parseFromString(html, "text/html");
      sanitizeDocument(doc);
      document.title = doc.title;
      document.documentElement.lang = doc.documentElement.lang;
      for (const link of document.querySelectorAll('link[rel="alternate"][hreflang]')) {
        link.remove();
      }
      for (const link of doc.querySelectorAll('link[rel="alternate"][hreflang]')) {
        document.head.append(link.cloneNode());
      }
      document.body.replaceWith(doc.body);
      if (push) {
        globalThis.history.pushState(null, "", url);
      }
      globalThis.scrollTo(0, 0);
      remount(url);
      return true;
    } catch {
      return false;
    }
  };
  const startNavigation = (url: string, push: boolean): void => {
    navigate(url, push)
      .then((ok) => {
        if (!ok) {
          fallback(url);
        }
      })
      .catch((error: unknown) => {
        console.error(error);
      });
  };
  const onClick = (event: MouseEvent): void => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const { target } = event;
    if (!(target instanceof Element)) {
      return;
    }
    const anchor = target.closest<HTMLAnchorElement>("a[href]");
    if (anchor === null || anchor.hasAttribute("download")) {
      return;
    }
    const targetAttr = anchor.getAttribute("target");
    if (targetAttr !== null && targetAttr !== "_self") {
      return;
    }
    const url = new URL(anchor.href),
      here = globalThis.location;
    if (url.origin !== here.origin) {
      return;
    }
    if (url.pathname === here.pathname && url.search === here.search) {
      return;
    }
    event.preventDefault();
    startNavigation(`${url.pathname}${url.search}${url.hash}`, true);
  };
  const onPopState = (): void => {
    const here = globalThis.location;
    startNavigation(`${here.pathname}${here.search}${here.hash}`, false);
  };
  document.addEventListener("click", onClick);
  globalThis.addEventListener("popstate", onPopState);
  return (): void => {
    document.removeEventListener("click", onClick);
    globalThis.removeEventListener("popstate", onPopState);
  };
}
