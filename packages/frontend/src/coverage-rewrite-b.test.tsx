// @vitest-environment happy-dom
import { Fragment, h, render } from "preact";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { connectSocket, type ApiWebSocket } from "./client/api-socket.ts";
import { useSignInForm } from "./client/auth.ts";
import * as frontend from "./client/frontend.ts";
import { createFormControls } from "./client/form.ts";
import { mountIslands } from "./client/islands.ts";
import {
  focusHashTarget,
  focusSwappedDocument,
  sanitizeDocument,
  syncAlternateLinks,
} from "./client/navigation-dom.ts";
import { syncHead } from "./client/spa-head.ts";
import { createClientPageRenderer } from "./client/spa.ts";
import { Image, ImageContext } from "./render/image.ts";
import { defineIsland } from "./render/island.ts";
import { renderPage } from "./render/render.ts";
import { Slot, composePage } from "./render/slot.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";
import { itemMatch, setupClientRoot } from "./client.test-helpers.tsx";

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function failWith(message: string): Promise<never> {
  const failure: unknown = message;
  throw failure;
}

const signInRun = async (replace: boolean): Promise<void> => {
  const assign = vi.fn();
  const replaceFn = vi.fn();
  vi.stubGlobal("location", { assign, href: "http://localhost/login", replace: replaceFn });
  const form = createFormControls<{ email: string }>({
    bodyFields: { email: { required: true } },
    path: "/api/test",
  });
  const Login = () => {
    const state = useSignInForm(form, async () => ({ name: "Mina" }), {
      messages: { signedIn: () => "Signed in." },
      next: "/account",
      replace,
    });
    return (
      <form {...state.attrs} ref={state.formRef}>
        <input name={state.fields.email.name} value="mina@example.com" />
        <button type="submit">Sign in</button>
      </form>
    );
  };
  const container = document.createElement("div");
  document.body.append(container);
  render(h(Login, null), container);
  await flush(2);
  container
    .querySelector("form")
    ?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  await flush(3);
  if (replace) {
    expect(replaceFn).toHaveBeenCalledWith("/account");
  } else {
    expect(assign).toHaveBeenCalledWith("/account");
  }
  render(null, container);
  container.remove();
  vi.unstubAllGlobals();
};

describe("coverage rewrite b", () => {
  it("frontend entry exposes the public surface", () => {
    expect(typeof frontend.definePage).toBe("function");
    expect(frontend.withReturnPath("/login", "/app")).toBe("/login?next=%2Fapp");
  });

  it("socket url and error event shapes", () => {
    const listeners = new Map<string, (event: { data?: unknown }) => void>();
    const urls: string[] = [];
    const factory = (url: string): ApiWebSocket => {
      urls.push(url);
      return {
        addEventListener: (type, listener) => listeners.set(type, listener),
        close: () => undefined,
        send: () => undefined,
      };
    };
    const errors: unknown[] = [];
    connectSocket(
      "socket",
      { onError: (error) => errors.push(error), onMessage: () => undefined },
      factory,
    );
    expect(urls[0]).toContain("/socket");
    const event = { data: "broken" };
    listeners.get("error")?.(event);
    listeners.get("error")?.({});
    expect(errors[0]).toBe("broken");
    expect(errors[1]).toEqual({});
  });

  it("sign-in navigates with assign and replace when unhandled", async () => {
    await signInRun(false);
    await signInRun(true);
  });

  it("form file fields and late controls", async () => {
    const form = createFormControls<{ avatar: File }>({
      bodyFields: { avatar: { kind: "file", required: true } },
      path: "/api/test",
    });
    expect(form.fields.avatar.type).toBe("file");
    const controls = createFormControls<{ name: string }>({
      bodyFields: { name: { required: true } },
      path: "/api/test",
    });
    document.body.innerHTML =
      '<form action="/api/test" method="post"><p data-kamski-error-for="name"></p><button type="submit">Save</button></form>';
    const element = document.querySelector<HTMLFormElement>("form");
    if (element === null) {
      throw new Error("form missing");
    }
    const unbind = controls.bind(element, {
      onError: () => undefined,
      onSubmit: () => {
        throw Object.assign(new Error("invalid"), {
          issues: [{ code: "required", message: "is required", path: ["body", "name"] }],
          kind: "validation",
          status: 400,
        });
      },
    });
    const input = document.createElement("input");
    input.name = "name";
    element.append(input);
    element.dispatchEvent(new Event("submit", { cancelable: true }));
    await flush(3);
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.getAttribute("aria-describedby")).toBeTruthy();
    unbind();
  });

  it("island mount failures wrap non-Error values", async () => {
    document.body.innerHTML = `<kamski-island data-kamski-island="Counter" data-kamski-id="0" data-kamski-trigger="load"><button type="button">0</button></kamski-island>${String.raw`<script type="application/json" data-kamski-payload>[{"id":0,"name":"Counter","src":"/assets/islands/Counter.js","props":"[\"json\",{}]","trigger":"load"}]</script>`}`;
    await expect(mountIslands({ importModule: async () => failWith("offline") })).rejects.toThrow(
      "offline",
    );
  });

  it("navigation dom edges", () => {
    const doc = document.implementation.createHTMLDocument("x");
    doc.head.innerHTML = '<meta http-equiv="content-type" content="text/html">';
    sanitizeDocument(doc);
    expect(doc.head.querySelector("meta")).not.toBeNull();
    document.head.innerHTML =
      '<link rel="alternate" hreflang="ja"><link rel="alternate" hreflang="en" href="/about">';
    document.body.innerHTML = '<a hreflang="ja">Japanese</a><h1 id="top" tabindex="0">Top</h1>';
    const i18n = { defaultLocale: "en", locales: ["en", "ja"], prefixDefaultLocale: false };
    syncAlternateLinks("/about", "http://localhost/about", i18n);
    syncAlternateLinks(undefined, "http://localhost/about", i18n);
    expect(focusHashTarget("/about#top")).toBe(true);
    focusSwappedDocument("/about", false);
    expect(document.activeElement?.id).toBe("top");
  });

  it("spa head keeps identical structured data", () => {
    syncHead("Title", { structuredData: { "@type": "Thing", name: "x" } }, "/x");
    const script = document.head.querySelector('script[type="application/ld+json"]');
    syncHead("Title", { structuredData: { "@type": "Thing", name: "x" } }, "/x");
    expect(document.head.querySelector('script[type="application/ld+json"]')).toBe(script);
  });
});

describe("coverage rewrite b render", () => {
  it("image jpg fallback and position-only style", () => {
    const manifest = {
      "photo.jpg": {
        height: 100,
        variants: [
          { format: "jpeg", src: "/images/photo-400.jpg", width: 400 },
          { format: "webp", src: "/images/photo-400.webp", width: 400 },
        ],
        width: 200,
      },
    };
    const page = renderPage(
      h(
        ImageContext.Provider,
        { value: manifest },
        h(Image, { alt: "photo", position: "top", src: "photo.jpg" }),
      ),
    );
    expect(page.bodyHtml).toContain("object-position:top");
    expect(page.bodyHtml).toContain("/images/photo-400.jpg");
  });

  it("slot composition edges", () => {
    expect(renderPage(h(Slot, null)).bodyHtml).toBe("");
    const single = composePage(() => h(Fragment, null, h("p", null, "one")), {}, true);
    expect(single.slots).toEqual({});
    const empty = composePage(() => h(Fragment, null), {}, true);
    expect(empty.slots).toEqual({});
    const named = composePage(
      () => h(Fragment, null, h(Slot, { name: "side" }), h("p", null, "body")),
      {},
      true,
    );
    expect(named.slots.side).toBeDefined();
  });

  it("none island with children renders children marker", () => {
    const Static = defineIsland(() => h("p", null, "static"), { trigger: "none" });
    const page = renderPage(h(Static, null, h("span", null, "child")));
    expect(page.bodyHtml).toContain("static");
    expect(page.bodyHtml).toContain("child");
    expect(page.islands).toEqual([]);
  });
});

describe("coverage rewrite b spa", () => {
  it("error component without alert focuses root", async () => {
    const root = setupClientRoot("/items/7");
    const renderer = createClientPageRenderer({
      importModule: async () => ({
        default: () => h("main", null, "item"),
        page: {
          error: () => h("section", null, h("h1", null, "Failed")),
          load: async () => {
            throw new Error("boom");
          },
        },
      }),
      root,
    });
    await renderer.show(itemMatch(), { focus: true, onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("Failed");
    expect(document.activeElement?.textContent).toBe("Failed");
  });

  it("error component alert without tabindex receives one", async () => {
    const root = setupClientRoot("/items/7");
    const renderer = createClientPageRenderer({
      importModule: async () => ({
        default: () => h("main", null, "item"),
        page: {
          error: () => h("div", { role: "alert" }, "Failed"),
          load: async () => {
            throw new Error("boom");
          },
        },
      }),
      root,
    });
    await renderer.show(itemMatch(), { focus: true, onRedirect: vi.fn(), url: "/items/7" });
    const alert = root.querySelector('[role="alert"]');
    expect(alert?.getAttribute("tabindex")).toBe("-1");
    expect(document.activeElement).toBe(alert);
  });

  it("notFound uses default title and route without src prefetches empty", async () => {
    const root = setupClientRoot("/items/7");
    const { notFound } = await import("./routing/load.ts");
    const renderer = createClientPageRenderer({
      defaultTitle: "App",
      importModule: async () => ({
        default: () => h("main", null, "item"),
        page: {
          load: async () => notFound(),
        },
      }),
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(document.title).toBe("App");
    const noSrc = itemMatch();
    delete noSrc.route.src;
    renderer.prefetch(noSrc, "/app/items/7", 30_000);
    await flush(2);
  });

  it("stale module load failure does not draw error", async () => {
    const root = setupClientRoot("/items/7");
    let rejectFirst!: (error: Error) => void;
    let calls = 0;
    const renderer = createClientPageRenderer({
      importModule: async (src: string) => {
        calls += 1;
        if (src.includes("first")) {
          return new Promise((_resolve, reject) => {
            rejectFirst = reject;
          });
        }
        return { default: () => h("main", null, "second"), page: {} };
      },
      root,
    });
    const first = itemMatch();
    first.route = { ...first.route, src: "/assets/pages/first.js" };
    const shownFirst = renderer.show(first, { onRedirect: vi.fn(), url: "/items/7" });
    await flush(2);
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("second");
    rejectFirst(new Error("late failure"));
    await shownFirst;
    await flush(2);
    expect(root.textContent).toContain("second");
    expect(calls).toBeGreaterThan(1);
  });

  it("svg root without heading cannot take focus", async () => {
    const root = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    document.body.append(root);
    const renderer = createClientPageRenderer({
      importModule: async () => ({
        default: () => h("main", null, "item"),
        page: {},
      }),
      root,
    });
    await renderer.show(itemMatch(), { focus: true, onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("item");
  });
});
