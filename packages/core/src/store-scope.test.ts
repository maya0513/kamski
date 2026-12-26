import { describe, expect, it } from "vite-plus/test";
import {
  assertJobDedupeStore,
  createMemoryJobDedupeStore,
  defineDeferredJobDedupeStore,
} from "./job-dedupe.ts";
import { defineDeferredObjectStore, type ObjectStore } from "./storage.ts";
import {
  assertResolvedStoreScope,
  assertStoreScope,
  declaredStoreScope,
  isStoreScope,
} from "./store-scope.ts";

describe("store scope declaration", () => {
  it("accepts the three scopes and rejects anything else", () => {
    expect(isStoreScope("process")).toBe(true);
    expect(isStoreScope("host")).toBe(true);
    expect(isStoreScope("shared")).toBe(true);
    expect(isStoreScope(undefined)).toBe(false);
    expect(isStoreScope("single-process")).toBe(false);
    expect(assertStoreScope("host", "example store")).toBe("host");
    expect(() => assertStoreScope(undefined, "example store")).toThrow(
      'example store must declare scope "process", "host", or "shared"',
    );
    expect(() => assertStoreScope("global", "example store")).toThrow(TypeError);
  });

  it("reads the declared scope from deferred store options", () => {
    expect(declaredStoreScope({ scope: "shared" }, "defineDeferredExampleStore")).toBe("shared");
    expect(() => declaredStoreScope({}, "defineDeferredExampleStore")).toThrow(
      "defineDeferredExampleStore must declare scope",
    );
    expect(() => declaredStoreScope(undefined, "defineDeferredExampleStore")).toThrow(
      "defineDeferredExampleStore must declare scope",
    );
  });

  it("rejects a resolved store whose scope differs from the declaration", () => {
    expect(() => {
      assertResolvedStoreScope("defineDeferredExampleStore", "shared", { scope: "shared" });
    }).not.toThrow();
    expect(() => {
      assertResolvedStoreScope("defineDeferredExampleStore", "shared", { scope: "process" });
    }).toThrow(
      'defineDeferredExampleStore declares scope "shared" but the store it resolves to declares scope "process"',
    );
    expect(() => {
      assertResolvedStoreScope("defineDeferredExampleStore", "shared", {});
    }).toThrow("declares scope undefined");
    expect(() => {
      assertResolvedStoreScope("defineDeferredExampleStore", "shared", null);
    }).toThrow("declares scope undefined");
    expect(() => {
      assertResolvedStoreScope("defineDeferredExampleStore", "shared", { scope: 42 });
    }).toThrow("declares scope undefined");
  });

  it("requires the scope declaration on deferred object and job dedupe stores", () => {
    expect(() => defineDeferredObjectStore(() => ({}) as ObjectStore, {} as never)).toThrow(
      "defineDeferredObjectStore must declare scope",
    );
    expect(() =>
      defineDeferredJobDedupeStore(() => createMemoryJobDedupeStore(), {} as never),
    ).toThrow("defineDeferredJobDedupeStore must declare scope");
    const deferred = defineDeferredJobDedupeStore(() => createMemoryJobDedupeStore(), {
      scope: "shared",
    });
    expect(deferred.store.scope).toBe("shared");
    expect(() => {
      deferred.bind({});
    }).toThrow(
      'defineDeferredJobDedupeStore declares scope "shared" but the store it resolves to declares scope "process"',
    );
  });

  it("declares the memory job dedupe store as process scope", () => {
    expect(createMemoryJobDedupeStore().scope).toBe("process");
  });

  it("rejects a job dedupe store without a scope declaration", () => {
    const { scope: _scope, ...undeclared } = createMemoryJobDedupeStore();
    expect(() => assertJobDedupeStore(undeclared)).toThrow(
      'defineJobs dedupeStore must be a job dedupe store with claim, peek, complete, and release, declaring scope "process", "host", or "shared"',
    );
    expect(assertJobDedupeStore(createMemoryJobDedupeStore())?.scope).toBe("process");
    expect(assertJobDedupeStore(undefined)).toBeNull();
  });
});
