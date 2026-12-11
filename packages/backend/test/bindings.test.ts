import { describe, expect, it } from "vite-plus/test";
import {
  createDeferredSessionStore,
  createMemorySessionStore,
  requireWorkerBinding,
} from "../src/index.ts";

interface Data {
  userId: string;
}

describe("requireWorkerBinding", () => {
  it("returns the named binding from the worker env", () => {
    const db = { prepare: () => null };
    expect(requireWorkerBinding({ DB: db }, "DB", "d1")).toBe(db);
  });

  it("throws with the config key to declare when the binding is missing", () => {
    expect(() => requireWorkerBinding({}, "DB", "d1")).toThrow(
      "the DB d1 binding is missing from the worker env: declare cloudflare.d1Bindings in kamski.config.ts",
    );
    expect(() => requireWorkerBinding({ SESSIONS: undefined }, "SESSIONS", "kv")).toThrow(
      "the SESSIONS kv binding is missing from the worker env: declare cloudflare.kvBindings in kamski.config.ts",
    );
  });

  it("throws when the env is not an object", () => {
    expect(() => requireWorkerBinding(undefined, "DB", "d1")).toThrow(
      "missing from the worker env",
    );
    expect(() => requireWorkerBinding(null, "DB", "d1")).toThrow("missing from the worker env");
    expect(() => requireWorkerBinding("env", "DB", "d1")).toThrow("missing from the worker env");
  });
});

describe("createDeferredSessionStore", () => {
  it("throws until bind receives the worker env, then delegates to the created store", async () => {
    let created = 0;
    const deferred = createDeferredSessionStore<Data, { label: string }>({
      binding: "SESSIONS",
      create: () => {
        created += 1;
        return createMemorySessionStore<Data>();
      },
      kind: "kv",
    });
    await expect(deferred.store.get("a")).rejects.toThrow(
      "the SESSIONS kv binding is not bound: declare cloudflare.kvBindings in kamski.config.ts and let createCtx receive the worker env",
    );
    await expect(deferred.store.set("a", { userId: "7" })).rejects.toThrow("is not bound");
    await expect(deferred.store.delete("a")).rejects.toThrow("is not bound");
    expect(() => {
      deferred.bind({});
    }).toThrow("missing from the worker env");
    deferred.bind({ SESSIONS: { label: "kv" } });
    await deferred.store.set("a", { userId: "7" }, { ttlSeconds: 3600 });
    await expect(deferred.store.get("a")).resolves.toMatchObject({ data: { userId: "7" } });
    deferred.bind({ SESSIONS: { label: "other" } });
    expect(created).toBe(1);
    await deferred.store.delete("a");
    await expect(deferred.store.get("a")).resolves.toBeUndefined();
  });
});
