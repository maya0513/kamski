import { describe, expect, it } from "vite-plus/test";
import { d1Binding, kvBinding } from "../src/bindings.ts";

describe("d1Binding", () => {
  it("returns the named binding from the worker env", () => {
    const db = { batch: async () => [], prepare: () => ({}) };
    expect(d1Binding({ DB: db }, "DB")).toBe(db);
  });

  it("names the missing binding and its declaration site", () => {
    for (const env of [
      undefined,
      null,
      "env",
      {},
      { DB: {} },
      { DB: { prepare: () => ({}) } },
      { DB: { batch: async () => [] } },
      { DB: { batch: async () => [], prepare: 1 } },
      { DB: { batch: 1, prepare: () => ({}) } },
    ]) {
      expect(() => d1Binding(env, "DB")).toThrow(
        "the DB d1 binding is missing from the worker env: declare cloudflare.d1Bindings in kamski.config.ts",
      );
    }
  });
});

describe("kvBinding", () => {
  it("returns the named binding from the worker env", () => {
    const kv = {
      delete: async () => {},
      get: async () => null,
      put: async () => {},
    };
    expect(kvBinding({ PAGE_CACHE: kv }, "PAGE_CACHE")).toBe(kv);
  });

  it("names the missing binding and its declaration site", () => {
    for (const env of [
      undefined,
      null,
      42,
      {},
      { PAGE_CACHE: { get: async () => null } },
      { PAGE_CACHE: { put: async () => {}, delete: async () => {} } },
      { PAGE_CACHE: { get: async () => null, delete: async () => {} } },
      { PAGE_CACHE: { get: async () => null, put: async () => {} } },
      { PAGE_CACHE: { get: 1, put: async () => {}, delete: async () => {} } },
    ]) {
      expect(() => kvBinding(env, "PAGE_CACHE")).toThrow(
        "the PAGE_CACHE kv binding is missing from the worker env: declare cloudflare.kvBindings in kamski.config.ts",
      );
    }
  });
});
