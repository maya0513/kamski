// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { createValidationError } from "./client/api-client.ts";
import { buildUrl, parseRouteSegments } from "./client/api-url.ts";
import { createFormControls } from "./client/form.ts";
import { installClientNavigation } from "./client/navigation.ts";
import { focusHashTarget, focusSwappedDocument } from "./client/navigation-dom.ts";
import { redirect } from "./routing/load.ts";
import { flush } from "../../../scripts/test-helpers/async-helpers.ts";
import { clickLink, spaRoutes, submitForm } from "./client.test-helpers.tsx";

function formFrom(html: string): HTMLFormElement {
  document.body.innerHTML = `<form action="/api/test" method="post">${html}</form>`;
  const form = document.querySelector("form");
  if (!(form instanceof HTMLFormElement)) {
    throw new TypeError("form element missing");
  }
  return form;
}

beforeEach(() => {
  vi.spyOn(globalThis, "scrollTo").mockImplementation(() => undefined);
  globalThis.history.pushState(null, "", "/");
});

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("form edges", () => {
  it("shows an issue under its last path segment outside the body", async () => {
    const form = formFrom(
      '<input name="z"><p data-kamski-error-for="y"></p><p data-kamski-error-for="z"></p>',
    );
    const issues = [{ code: "custom", message: "bad z", path: ["query", "y", "z"] }];
    createFormControls({ path: "/api/test" }).bind(form, {
      onError: vi.fn(),
      onSubmit: () => {
        throw createValidationError(issues, { error: "validation_failed", issues });
      },
    });
    submitForm(form);
    await flush();
    expect(document.querySelector('[data-kamski-error-for="z"]')?.textContent).toBe("bad z");
    expect(document.querySelector('[data-kamski-error-for="y"]')?.textContent).toBe("");
  });

  it("assigns distinct positive error element ids and does not warn when displayed", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const form = formFrom(
      '<input name="a"><p data-kamski-error-for="a"></p><p data-kamski-error-for="a"></p>',
    );
    const issues = [{ code: "custom", message: "bad", path: ["body", "a"] }];
    createFormControls({ path: "/api/test" }).bind(form, {
      onError: vi.fn(),
      onSubmit: () => {
        throw createValidationError(issues, { error: "validation_failed", issues });
      },
    });
    const ids = [...document.querySelectorAll("[data-kamski-error-for]")].map((el) => el.id);
    expect(ids[0]).toMatch(/^kamski-error-a-\d+$/u);
    expect(ids[1]).toMatch(/^kamski-error-a-\d+$/u);
    expect(ids[0]).not.toBe(ids[1]);
    submitForm(form);
    await flush();
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns exactly about undisplayed fields", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const form = formFrom('<input name="a">');
    const issues = [
      { code: "custom", message: "one", path: ["body", "x"] },
      { code: "custom", message: "two", path: ["body", "x"] },
      { code: "custom", message: "three", path: ["body", "y"] },
    ];
    createFormControls({ path: "/api/test" }).bind(form, {
      onError: vi.fn(),
      onSubmit: () => {
        throw createValidationError(issues, { error: "validation_failed", issues });
      },
    });
    submitForm(form);
    await flush();
    expect(warn).toHaveBeenCalledWith(
      'kamski: the form has no error display element for field(s) "x", "y" declared by the endpoint; their validation error(s) cannot be shown: x: one two; y: three',
    );
  });

  it("warns only about missing required fields, naming them exactly", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const form = formFrom('<input name="present">');
    createFormControls({
      bodyFields: {
        first: { required: true },
        optional: { required: false },
        second: { required: true },
      },
      path: "/api/test",
    }).bind(form, { onError: vi.fn(), onSubmit: vi.fn() });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(
      'kamski: the form does not provide required field(s) "first", "second" declared by the endpoint; their submitted values will be undefined unless they are supplied outside the form',
    );
  });

  it("omits blank optional coerce fields but keeps blank array and text values", async () => {
    const form = formFrom(
      '<input name="count" value=""><input name="tags" value=""><input name="tags" value="5">' +
        '<input name="note" value="">',
    );
    const onSubmit = vi.fn((_values: Record<string, unknown>): void => undefined);
    createFormControls({
      bodyFields: {
        count: { kind: "coerce-number" },
        note: {},
        tags: { array: true, kind: "coerce-number" },
      },
      path: "/api/test",
    }).bind(form, { onError: vi.fn(), onSubmit });
    submitForm(form);
    await flush();
    expect(onSubmit).toHaveBeenCalledWith({ note: "", tags: ["", "5"] });
  });

  it("makes the error summary focusable on a plain failure", async () => {
    const form = formFrom('<input name="a"><div data-kamski-error-summary></div>');
    createFormControls({ path: "/api/test" }).bind(form, {
      onError: vi.fn(),
      onSubmit: () => {
        throw new Error("nope");
      },
    });
    submitForm(form);
    await flush();
    const summary = document.querySelector("[data-kamski-error-summary]");
    expect(summary?.getAttribute("tabindex")).toBe("-1");
    expect(summary?.textContent).toBe("nope");
  });

  it("binds field kinds only when declared", () => {
    const controls = createFormControls<{ plain: string; typed: string }>({
      bodyFields: {
        plain: {},
        typed: { kind: "coerce-number" },
      },
      path: "/api/test",
    });
    expect(controls.fields.plain).not.toHaveProperty("kind");
    expect(controls.fields.typed.kind).toBe("coerce-number");
  });
});

describe("api url edges", () => {
  it("encodes dot params", () => {
    const route = { key: "GET /x", method: "GET", path: "/x/[id]/[...rest]" };
    expect(
      buildUrl(
        { route, segments: parseRouteSegments(route.path) },
        { params: { id: ".", rest: ["a", ".", "b"] } },
      ),
    ).toBe("/x/%2E/a/%2E/b");
  });
  it("encodes a slash inside one rest segment and rejects malformed rest params", () => {
    const route = { key: "GET /x", method: "GET", path: "/x/[...rest]" },
      prepared = { route, segments: parseRouteSegments(route.path) };
    expect(buildUrl(prepared, { params: { rest: ["a/b"] } })).toBe("/x/a%2Fb");
    expect(buildUrl(prepared, { params: { rest: [".."] } })).toBe("/x/%2E%2E");
    expect(() => buildUrl(prepared, { params: { rest: "a/b" } })).toThrow(
      new TypeError('param "rest" must be an array of segment strings'),
    );
    expect(() => buildUrl(prepared, { params: { rest: [""] } })).toThrow(
      new TypeError('param "rest" must not contain an empty segment string'),
    );
  });
});

describe("hash focus edges", () => {
  it("ignores a bare hash and focuses the heading when the target is missing", () => {
    document.body.innerHTML = '<h1 id="">Title</h1>';
    expect(focusHashTarget("/page#")).toBe(false);
    document.body.innerHTML = "<h1>Title</h1>";
    focusSwappedDocument("/page#missing", true);
    expect(document.activeElement?.tagName).toBe("H1");
  });

  it("scrolls the hash target into view", () => {
    document.body.innerHTML = '<div id="details">details</div>';
    const target = document.querySelector<HTMLElement>("#details");
    if (target === null) {
      throw new TypeError("target missing");
    }
    const scrollIntoView = vi.fn();
    target.scrollIntoView = scrollIntoView;
    expect(focusHashTarget("/page#details")).toBe(true);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(target);
  });
});

function spaSetup(options: {
  body: string;
  importModule?(src: string): Promise<unknown>;
  url: string;
}) {
  document.head.innerHTML = "<title>Shell</title>";
  document.body.innerHTML = options.body;
  globalThis.history.pushState(null, "", options.url);
  const fallback = vi.fn();
  const uninstall = installClientNavigation({
    fallback,
    importModule: async (src: string) => {
      if (options.importModule !== undefined) {
        return options.importModule(src);
      }
      await Promise.resolve();
      return { default: () => <main>{src}</main>, page: { title: src } };
    },
    lang: "en",
    routes: spaRoutes,
    title: "App",
  });
  return { fallback, uninstall };
}

describe("spa navigation focus edges", () => {
  it("focuses the hash target after a click transition but not on pop", async () => {
    const { uninstall } = spaSetup({
      body: '<div data-kamski-client-root=""></div><div id="details">details</div><a href="/app/items/7#details">item</a>',
      url: "/app/items",
    });
    await flush(6);
    clickLink("/app/items/7#details");
    await flush(6);
    expect(document.activeElement?.id).toBe("details");
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    expect(document.activeElement).toBe(other);
    globalThis.history.pushState(null, "", "/app/items/8#details");
    globalThis.dispatchEvent(new PopStateEvent("popstate"));
    await flush(6);
    expect(document.activeElement).not.toBe(document.querySelector("#details"));
    uninstall();
  });

  it("does not focus the hash target on boot", async () => {
    const { uninstall } = spaSetup({
      body: '<div data-kamski-client-root=""></div><div id="details">details</div>',
      url: "/app/items#details",
    });
    await flush(6);
    expect(document.activeElement?.id).not.toBe("details");
    uninstall();
  });

  it("focuses the hash target after a programmatic navigation", async () => {
    const { uninstall } = spaSetup({
      body: '<div data-kamski-client-root=""></div><div id="details">details</div>',
      url: "/app/items",
    });
    await flush(6);
    globalThis.dispatchEvent(
      new CustomEvent("kamski:navigate", {
        detail: { replace: false, url: "/app/items/7#details" },
      }),
    );
    await flush(6);
    expect(document.activeElement?.id).toBe("details");
    uninstall();
  });

  it("focuses the hash target after an in-scope redirect", async () => {
    const { uninstall } = spaSetup({
      body: '<div data-kamski-client-root=""></div><div id="details">details</div><a href="/app/items/7">item</a>',
      importModule: async (src: string) => {
        await Promise.resolve();
        if (src.includes("item.js")) {
          return {
            default: () => <main>never</main>,
            page: {
              load: () => redirect("/app/items#details"),
            },
          };
        }
        return { default: () => <main>{src}</main>, page: { title: src } };
      },
      url: "/app/items",
    });
    await flush(6);
    clickLink("/app/items/7");
    await flush(12);
    expect(globalThis.location.pathname).toBe("/app/items");
    expect(document.activeElement?.id).toBe("details");
    uninstall();
  });
});

describe("spa module and race edges", () => {
  it("keeps the newer page when an older load resolves late", async () => {
    let releaseFirst: (() => void) | undefined;
    const { uninstall } = spaSetup({
      body: '<div data-kamski-client-root=""></div><a href="/app/items/7">seven</a><a href="/app/items/8">eight</a>',
      importModule: async (src: string) => {
        await Promise.resolve();
        return {
          default: () => <main>{src}</main>,
          page: {
            load: async (ctx: { params: Record<string, string> }) => {
              if (ctx.params.id === "7") {
                await new Promise<void>((resolve) => {
                  releaseFirst = resolve;
                });
              }
              return {};
            },
            title: src,
          },
        };
      },
      url: "/app/items",
    });
    await flush(6);
    clickLink("/app/items/7");
    await flush(6);
    clickLink("/app/items/8");
    await flush(12);
    expect(globalThis.location.pathname).toBe("/app/items/8");
    expect(document.querySelector("[data-kamski-client-root]")?.textContent).toContain("item.js");
    releaseFirst?.();
    await flush(6);
    expect(globalThis.location.pathname).toBe("/app/items/8");
    expect(document.querySelector("[data-kamski-client-root]")?.textContent).toContain("item.js");
    uninstall();
  });
});
