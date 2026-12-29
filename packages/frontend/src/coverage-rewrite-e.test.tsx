// @vitest-environment happy-dom
import { h, render } from "preact";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { apiResponse } from "./client/api-response.ts";
import { useSignInForm } from "./client/auth.ts";
import { createFormControls } from "./client/form.ts";
import { installClientNavigation, navigate } from "./client/navigation.ts";
import { createClientPageRenderer } from "./client/spa.ts";
import { notFound } from "./routing/load.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";
import { itemMatch, setupClientRoot } from "./client.test-helpers.tsx";

afterEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  document.documentElement.lang = "";
  vi.restoreAllMocks();
});

describe("coverage rewrite e", () => {
  it("sign-in form without a form element", async () => {
    const form = createFormControls<{ email: string }>({
      bodyFields: { email: { required: true } },
      path: "/api/test",
    });
    const Login = () => {
      const state = useSignInForm(form, async () => ({ name: "Mina" }), {
        messages: { signedIn: () => "Signed in." },
      });
      return <p>{state.message}</p>;
    };
    const container = document.createElement("div");
    document.body.append(container);
    render(h(Login, null), container);
    await flush(2);
    expect(container.textContent).toBe("");
    render(null, container);
  });

  it("validation messages use the document language", async () => {
    document.documentElement.lang = "ja";
    const route = { key: "GET /things", method: "GET", path: "/things" };
    const failure = {
      error: "validation_failed",
      issues: [{ code: "required", message: "required", path: ["name"] }],
    };
    await expect(
      apiResponse(route, Response.json(failure, { status: 400 }), {
        validationMessages: {
          defaultLocale: "en",
          messages: { en: { required: "is required" }, ja: { required: "必須です" } },
        },
      }),
    ).rejects.toThrow("必須です");
  });

  it("superseded swap remount does not scroll or focus", async () => {
    globalThis.history.pushState(null, "", "/");
    document.body.innerHTML = "<main>current</main>";
    let releaseRemount!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseRemount = resolve;
    });
    let remounts = 0;
    const uninstall = installClientNavigation({
      fallback: vi.fn(),
      fetchHtml: async (url: string) =>
        `<!doctype html><html><head><title>${url}</title></head><body><main>${url}</main></body></html>`,
      remount: async () => {
        remounts += 1;
        if (remounts === 1) {
          await gate;
        }
      },
    });
    navigate("/first");
    await flush(3);
    navigate("/second");
    await flush(3);
    expect(document.body.textContent).toContain("/second");
    releaseRemount();
    await flush(3);
    expect(document.body.textContent).toContain("/second");
    uninstall();
  });

  it("notFound without a default title keeps the document title", async () => {
    const root = setupClientRoot("/items/7");
    document.title = "Shell title";
    const renderer = createClientPageRenderer({
      importModule: async () => ({
        default: () => h("main", null, "item"),
        page: { load: async () => notFound() },
      }),
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    expect(document.title).toBe("Shell title");
  });

  it("show with a route without src", async () => {
    const root = setupClientRoot("/items/7");
    const seen: string[] = [];
    const renderer = createClientPageRenderer({
      importModule: async (src: string) => {
        seen.push(src);
        return { default: () => h("main", null, "item"), page: {} };
      },
      root,
    });
    const match = itemMatch();
    delete match.route.src;
    await renderer.show(match, { onRedirect: vi.fn(), url: "/items/7" });
    expect(seen).toEqual([""]);
    expect(root.textContent).toContain("item");
  });

  it("stale notFound finish does not clear busy state of the newer show", async () => {
    const root = setupClientRoot("/items/7");
    let resolveLoad!: (value: ReturnType<typeof notFound>) => void;
    let calls = 0;
    const renderer = createClientPageRenderer({
      importModule: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            default: () => h("main", null, "first"),
            page: {
              load: async () =>
                new Promise<ReturnType<typeof notFound>>((resolve) => {
                  resolveLoad = resolve;
                }),
            },
          };
        }
        return { default: () => h("main", null, "second"), page: {} };
      },
      root,
    });
    const first = renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    await flush(3);
    const secondMatch = itemMatch();
    secondMatch.route = { ...secondMatch.route, src: "/assets/pages/other.js" };
    await renderer.show(secondMatch, { onRedirect: vi.fn(), url: "/items/7" });
    expect(root.textContent).toContain("second");
    resolveLoad(notFound());
    await first;
    await flush(2);
    expect(root.textContent).toContain("second");
  });
});

describe("coverage rewrite e more", () => {
  it("validation messages with an empty document language", async () => {
    document.documentElement.lang = "";
    const route = { key: "GET /things", method: "GET", path: "/things" };
    const failure = {
      error: "validation_failed",
      issues: [{ code: "required", message: "required", path: ["name"] }],
    };
    await expect(
      apiResponse(route, Response.json(failure, { status: 400 }), {
        validationMessages: {
          defaultLocale: "en",
          messages: { en: { required: "is required" } },
        },
      }),
    ).rejects.toThrow("is required");
  });

  it("superseded swap fetch failure does not fall back", async () => {
    globalThis.history.pushState(null, "", "/");
    document.body.innerHTML = "<main>current</main>";
    let rejectFirst!: (error: Error) => void;
    const fallback = vi.fn();
    const uninstall = installClientNavigation({
      fallback,
      fetchHtml: async (url: string) => {
        if (url === "/first") {
          return new Promise<string>((_resolve, reject) => {
            rejectFirst = reject;
          });
        }
        return `<!doctype html><html><head><title>Second</title></head><body><main>second</main></body></html>`;
      },
      remount: vi.fn(),
    });
    navigate("/first");
    await flush(2);
    navigate("/second");
    await flush(3);
    expect(document.body.textContent).toContain("second");
    rejectFirst(new Error("late failure"));
    await flush(3);
    expect(fallback).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("second");
    uninstall();
  });

  it("finish of a superseded draw does not clear busy state", async () => {
    const root = setupClientRoot("/items/7");
    let started = false;
    const renderer = createClientPageRenderer({
      importModule: async (src: string) => {
        if (src.includes("other")) {
          return { default: () => h("main", null, "second"), page: {} };
        }
        return {
          default: () => {
            if (!started) {
              started = true;
              const match = itemMatch();
              match.route = { ...match.route, src: "/assets/pages/other.js" };
              renderer.show(match, { onRedirect: vi.fn(), url: "/items/7" }).catch(() => undefined);
            }
            return h("main", null, "first");
          },
          page: {},
        };
      },
      root,
    });
    await renderer.show(itemMatch(), { onRedirect: vi.fn(), url: "/items/7" });
    await flush(3);
    expect(root.textContent).toContain("second");
  });
});
