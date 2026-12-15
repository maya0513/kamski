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
