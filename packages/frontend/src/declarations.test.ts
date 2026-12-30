import { describe, expect, it } from "vite-plus/test";
import * as clientEntry from "./client/frontend.ts";
import * as serverEntry from "./index.ts";
import { defineMiddleware } from "./routing/middleware.ts";
import { defineLayout, definePage } from "./routing/page-declaration.ts";
import { defineHealth, defineLifecycle } from "@kamski-js/core";
import { assertServerDeclaration, defineServer } from "./server-declaration.ts";

const createCtx = (): Record<string, never> => ({});
const loadingComponent = (): null => null;

describe("defineServer and assertServerDeclaration", () => {
  it("returns the declaration it was given", () => {
    const declaration = defineServer<{ greeting: string }>({
      createCtx: () => ({ greeting: "hello" }),
      hooks: { onError: () => {} },
    });
    expect(assertServerDeclaration(declaration)).toBe(declaration);
  });

  it("rejects a missing or malformed default export", () => {
    expect(() => assertServerDeclaration(undefined)).toThrow(
      "kamski server file must default-export the result of defineServer",
    );
    expect(() => assertServerDeclaration("x")).toThrow(TypeError);
    expect(() => assertServerDeclaration({ createCtx: "x" })).toThrow(
      "kamski server declaration must declare createCtx as a function",
    );
    expect(() => assertServerDeclaration({ createCtx: () => ({}), extra: 1 })).toThrow(
      'kamski server declaration has an unknown field "extra"',
    );
  });

  it("rejects malformed env and bindings declarations", () => {
    expect(() => assertServerDeclaration({ createCtx, env: 42 })).toThrow(
      "kamski server declaration env must be a declaration with a non-empty shape",
    );
    expect(() => assertServerDeclaration({ createCtx, env: { shape: {} } })).toThrow(
      "kamski server declaration env must be a declaration with a non-empty shape",
    );
    expect(() => assertServerDeclaration({ createCtx, bindings: { shape: "x" } })).toThrow(
      "kamski server declaration bindings must be a declaration with a non-empty shape",
    );
    expect(
      assertServerDeclaration({
        bindings: { shape: { DB: {} } },
        createCtx,
        env: { shape: { APP_NAME: {} } },
      }),
    ).toBeDefined();
  });

  it("rejects malformed hooks and page cache stores", () => {
    expect(() => assertServerDeclaration({ createCtx, hooks: "x" })).toThrow(
      "kamski server declaration hooks must be an object",
    );
    expect(() => assertServerDeclaration({ createCtx, hooks: { onBogus: () => {} } })).toThrow(
      'kamski server declaration hooks has an unknown field "onBogus"',
    );
    expect(() => assertServerDeclaration({ createCtx, hooks: { onError: "x" } })).toThrow(
      "kamski server declaration hooks.onError must be a function",
    );
    expect(() => assertServerDeclaration({ createCtx, pageCacheStore: 42 })).toThrow(
      "pageCacheStore must be a page cache store",
    );
    expect(() =>
      assertServerDeclaration({ createCtx, pageCacheStore: { get: () => null } }),
    ).toThrow("pageCacheStore must be a page cache store");
    const store = {
      scope: "process",
      get: async () => null,
      invalidateTags: async () => {},
      set: async () => {},
    };
    expect(assertServerDeclaration({ createCtx, pageCacheStore: store })).toBeDefined();
    const { scope: _scope, ...undeclaredStore } = store;
    expect(() => assertServerDeclaration({ createCtx, pageCacheStore: undeclaredStore })).toThrow(
      "pageCacheStore must be a page cache store",
    );
    expect(assertServerDeclaration({ createCtx, pageCacheStore: () => store })).toBeDefined();
  });

  it("accepts health and lifecycle declarations sharing one lifecycle", () => {
    const lifecycle = defineLifecycle(),
      health = defineHealth({ lifecycle }),
      declaration = defineServer({ createCtx, health, lifecycle });
    expect(assertServerDeclaration(declaration)).toBe(declaration);
    expect(assertServerDeclaration({ createCtx, health })).toBeDefined();
    expect(assertServerDeclaration({ createCtx, lifecycle })).toBeDefined();
  });

  it("rejects malformed or mismatched health and lifecycle declarations", () => {
    expect(() => assertServerDeclaration({ createCtx, health: {} })).toThrow("defineHealth");
    expect(() => assertServerDeclaration({ createCtx, lifecycle: {} })).toThrow("defineLifecycle");
    expect(() =>
      assertServerDeclaration({
        createCtx,
        health: defineHealth(),
        lifecycle: defineLifecycle(),
      }),
    ).toThrow("must share one lifecycle");
  });
});

describe("definePage", () => {
  it("returns the declaration it was given", () => {
    const declaration = definePage({ render: "server", load: () => ({ greeting: "hello" }) });
    expect(declaration.render).toBe("server");
    expect(declaration.load?.()).toEqual({ greeting: "hello" });
  });
});

describe("defineLayout", () => {
  it("returns the declaration it was given", () => {
    const declaration = defineLayout({ loading: loadingComponent });
    expect(declaration).toEqual({ loading: loadingComponent });
  });
});

describe("defineMiddleware", () => {
  it("returns the middleware it was given and rejects other values", async () => {
    const middleware = defineMiddleware(async (_request, next) => next());
    await expect(
      middleware(new Request("http://localhost/"), async () => new Response("ok")),
    ).resolves.toBeInstanceOf(Response);
    expect(() => defineMiddleware("x" as never)).toThrow(
      "middleware must be declared with defineMiddleware",
    );
  });
});

describe("the public barrels", () => {
  it("export the same names from the server and client entries", () => {
    expect(Object.keys(clientEntry).toSorted()).toEqual(Object.keys(serverEntry).toSorted());
    expect(clientEntry.definePage).toBe(serverEntry.definePage);
    expect(clientEntry.defineServer).toBe(serverEntry.defineServer);
    expect(clientEntry.defineMiddleware).toBe(serverEntry.defineMiddleware);
    expect(clientEntry.defineLayout).toBe(serverEntry.defineLayout);
    expect(clientEntry.ImageContext).toBe(serverEntry.ImageContext);
    expect(clientEntry.withReturnPath("/login", "/app")).toBe("/login?next=%2Fapp");
  });
});
