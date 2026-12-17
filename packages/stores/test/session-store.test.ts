import { describe, expect, it } from "vite-plus/test";
import { createMemorySessionStore } from "../src/index.ts";
import {
  describeSessionStoreContract,
  type SessionStoreContractData,
} from "./session-store-contract.ts";

describeSessionStoreContract("createMemorySessionStore", () => ({
  cleanup: () => {},
  store: createMemorySessionStore<SessionStoreContractData>(),
}));

import { decodeSessionRow, sessionEntryExpired } from "../src/internal.ts";

describe("session row decoding", () => {
  it("decodes a live row and rejects expired or malformed rows", () => {
    expect(decodeSessionRow('{"userId":"7"}', Date.now() + 1000)).toMatchObject({
      data: { userId: "7" },
    });
    expect(decodeSessionRow('{"userId":"7"}', Date.now() - 1000)).toBeUndefined();
    expect(decodeSessionRow("not json", null)).toBeUndefined();
    expect(decodeSessionRow(42, null)).toBeUndefined();
    expect(decodeSessionRow('{"userId":"7"}', "soon")).toMatchObject({ data: { userId: "7" } });
  });

  it("reports expiry from the entry", () => {
    expect(sessionEntryExpired({})).toBe(false);
    expect(sessionEntryExpired({ expiresAt: Date.now() + 1000 })).toBe(false);
    expect(sessionEntryExpired({ expiresAt: Date.now() - 1000 })).toBe(true);
  });

  it("rejects a non-positive memory bound and evicts the oldest entry", async () => {
    expect(() => createMemorySessionStore({ maxEntries: 0 })).toThrow("positive integer");
    const store = createMemorySessionStore<{ n: number }>({ maxEntries: 1 });
    await store.set("a", { n: 1 });
    await store.set("b", { n: 2 });
    await expect(store.get("a")).resolves.toBeUndefined();
    await expect(store.get("b")).resolves.toMatchObject({ data: { n: 2 } });
  });

  it("keeps uncloneable data as given", async () => {
    const store = createMemorySessionStore<{ fn(): number }>(),
      data = { fn: () => 1 };
    await store.set("a", data);
    await expect(store.get("a")).resolves.toMatchObject({ data });
  });
});

describe("memory session store clone semantics", () => {
  it("isolates plain nested data in both directions", async () => {
    const store = createMemorySessionStore<{ roles: string[]; meta: { n: number } }>(),
      data = { meta: { n: 1 }, roles: ["admin"] };
    await store.set("a", data);
    data.roles.push("editor");
    data.meta.n = 2;
    const first = await store.get("a");
    expect(first?.data).toEqual({ meta: { n: 1 }, roles: ["admin"] });
    first?.data.roles.push("viewer");
    if (first !== undefined) {
      first.data.meta.n = 3;
    }
    await expect(store.get("a")).resolves.toMatchObject({
      data: { meta: { n: 1 }, roles: ["admin"] },
    });
  });

  it("keeps primitive values as they are", async () => {
    const store = createMemorySessionStore<unknown>();
    await Promise.all(
      [null, undefined, "text", true, 42n].map(async (value, index) => {
        await store.set(`primitive-${index}`, value);
        await expect(store.get(`primitive-${index}`)).resolves.toMatchObject({ data: value });
      }),
    );
    await store.set("a", { nan: Number.NaN, negZero: -0 });
    const entry = await store.get("a");
    const data = entry?.data as { nan: number; negZero: number };
    expect(Number.isNaN(data.nan)).toBe(true);
    expect(Object.is(data.negZero, -0)).toBe(true);
  });

  it("preserves shared references and cycles among plain objects", async () => {
    interface Node {
      name: string;
      shared?: { n: number };
      again?: { n: number };
      self?: Node;
    }
    const shared = { n: 1 },
      node: Node = { again: shared, name: "root", shared };
    node.self = node;
    const store = createMemorySessionStore<Node>();
    await store.set("a", node);
    const entry = await store.get("a");
    expect(entry?.data).not.toBe(node);
    expect(entry?.data.shared).toBe(entry?.data.again);
    expect(entry?.data.self).toBe(entry?.data);
    expect(entry?.data.shared).not.toBe(shared);
  });

  it("matches structuredClone on prototypes, keys, and array shape", async () => {
    const symbolKey = Symbol("hidden"),
      nullProto: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
    nullProto.visible = 1;
    nullProto[symbolKey as unknown as string] = 2;
    Object.defineProperty(nullProto, "secret", { enumerable: false, value: 3 });
    const sparse: unknown[] = [1];
    sparse.length = 3;
    sparse[2] = 3;
    (sparse as unknown as Record<string, unknown>).extra = "x";
    const protoKey = JSON.parse('{"__proto__":{"polluted":true},"a":2}') as Record<string, unknown>;
    const store = createMemorySessionStore<unknown>();
    await store.set("a", nullProto);
    const clonedNullProto = (await store.get("a"))?.data as Record<string, unknown>;
    expect(Object.getPrototypeOf(clonedNullProto)).toBe(Object.prototype);
    expect(Reflect.ownKeys(clonedNullProto)).toEqual(["visible"]);
    await store.set("a", sparse);
    const clonedSparse = (await store.get("a"))?.data as unknown[];
    expect(clonedSparse.length).toBe(3);
    expect(1 in clonedSparse).toBe(false);
    expect((clonedSparse as unknown as Record<string, unknown>).extra).toBe("x");
    await store.set("a", protoKey);
    const clonedProtoKey = (await store.get("a"))?.data as Record<string, unknown>;
    expect(Object.hasOwn(clonedProtoKey, "__proto__")).toBe(true);
    expect(Object.getPrototypeOf(clonedProtoKey)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("clones non-plain values through structuredClone", async () => {
    const boxPrototype = { custom: true };
    const store = createMemorySessionStore<unknown>(),
      when = new Date(1000),
      nested = {
        box: Object.assign(Object.create(boxPrototype) as object, { n: 1 }),
        map: new Map([["k", 1]]),
        when,
      };
    await store.set("a", nested);
    when.setTime(2000);
    const entry = await store.get("a"),
      data = entry?.data as { box: unknown; map: Map<string, number>; when: Date };
    expect(data.when).toBeInstanceOf(Date);
    expect(data.when.getTime()).toBe(1000);
    expect(data.map).toBeInstanceOf(Map);
    expect(data.map.get("k")).toBe(1);
    expect(Object.getPrototypeOf(data.box)).toBe(Object.prototype);
    expect(data.box).toEqual({ n: 1 });
    const exotic: number[] = [1, 2];
    Object.setPrototypeOf(exotic, { custom: true });
    await store.set("a", exotic);
    const list = (await store.get("a"))?.data as number[];
    expect(Array.isArray(list)).toBe(true);
    expect(Object.getPrototypeOf(list)).toBe(Array.prototype);
    expect(list).toEqual([1, 2]);
  });

  it("keeps uncloneable values and throwing getters as given", async () => {
    const store = createMemorySessionStore<unknown>(),
      symbol = Symbol("session"),
      withFunction = { fn: () => 1 },
      withSymbol = { symbol },
      throwing = {
        get value(): number {
          throw new Error("no value");
        },
      };
    await store.set("a", symbol);
    expect((await store.get("a"))?.data).toBe(symbol);
    await store.set("a", withFunction);
    expect((await store.get("a"))?.data).toBe(withFunction);
    await store.set("a", withSymbol);
    expect((await store.get("a"))?.data).toBe(withSymbol);
    await store.set("a", throwing);
    expect((await store.get("a"))?.data).toBe(throwing);
  });

  it("reads getters once into data properties and unfreezes the copy", async () => {
    let reads = 0;
    const source = Object.freeze({
        get n(): number {
          reads += 1;
          return 7;
        },
      }),
      store = createMemorySessionStore<{ n: number }>();
    await store.set("a", source);
    const entry = await store.get("a");
    expect(entry?.data).toEqual({ n: 7 });
    expect(reads).toBe(1);
    expect(Object.isFrozen(entry?.data)).toBe(false);
  });
});
