import { mountIslands } from "./islands.ts";

export type NavigationFetchHtml = (url: string) => Promise<string>;
export type NavigationRemount = (url: string) => void;
export type NavigationFallback = (url: string) => void;

export interface ClientNavigationOptions {
  fetchHtml?: NavigationFetchHtml;
  remount?: NavigationRemount;
  fallback?: NavigationFallback;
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
  const navigate = async (url: string, push: boolean): Promise<boolean> => {
    try {
      const html = await fetchHtml(url),
        doc = new DOMParser().parseFromString(html, "text/html");
      for (const script of doc.querySelectorAll("script[src]")) {
        script.remove();
      }
      document.title = doc.title;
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
