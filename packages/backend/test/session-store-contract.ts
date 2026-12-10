import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { SessionStore } from "../src/index.ts";

export interface SessionStoreContractData {
  userId: string;
}

export interface SessionStoreHandle {
  cleanup(): void;
  store: SessionStore<SessionStoreContractData>;
}

function entry(userId: string): { data: SessionStoreContractData; expiresAt: undefined } {
  return { data: { userId }, expiresAt: undefined };
}

export function describeSessionStoreContract(label: string, make: () => SessionStoreHandle): void {
  describe(label, () => {
    let handle: SessionStoreHandle;
    beforeEach(() => {
      handle = make();
    });
    afterEach(() => {
      handle.cleanup();
    });

    it("stores, reads, and deletes values", async () => {
      const { store } = handle;
      await expect(store.get("a")).resolves.toBeUndefined();
      await store.set("a", { userId: "7" });
      await expect(store.get("a")).resolves.toEqual(entry("7"));
      await store.delete("a");
      await expect(store.get("a")).resolves.toBeUndefined();
    });

    it("overwrites the value stored under an existing id", async () => {
      const { store } = handle;
      await store.set("a", { userId: "7" });
      await store.set("a", { userId: "8" });
      await expect(store.get("a")).resolves.toEqual(entry("8"));
    });

    it("keeps the values of different ids independent", async () => {
      const { store } = handle;
      await store.set("a", { userId: "7" });
      await store.set("b", { userId: "9" });
      await expect(store.get("a")).resolves.toEqual(entry("7"));
      await expect(store.get("b")).resolves.toEqual(entry("9"));
      await store.delete("a");
      await expect(store.get("b")).resolves.toEqual(entry("9"));
    });

    it("expires a value once the ttl given to set has passed", async () => {
      const { store } = handle;
      await store.set("a", { userId: "7" }, { ttlSeconds: 0 });
      await expect(store.get("a")).resolves.toBeUndefined();
    });

    it("keeps a value until the ttl given to set passes", async () => {
      const { store } = handle,
        now = vi.spyOn(Date, "now").mockReturnValue(1000);
      try {
        await store.set("a", { userId: "7" }, { ttlSeconds: 3600 });
        await expect(store.get("a")).resolves.toEqual({
          data: { userId: "7" },
          expiresAt: 1000 + 3600 * 1000,
        });
      } finally {
        now.mockRestore();
      }
    });

    it("reports no expiry for a value stored without a ttl", async () => {
      const { store } = handle;
      await store.set("a", { userId: "7" });
      await expect(store.get("a")).resolves.toEqual(entry("7"));
    });

    it("reports the replaced expiry when a value is overwritten with a new ttl", async () => {
      const { store } = handle,
        now = vi.spyOn(Date, "now").mockReturnValue(1000);
      try {
        await store.set("a", { userId: "7" }, { ttlSeconds: 10 });
        now.mockReturnValue(5000);
        await store.set("a", { userId: "8" }, { ttlSeconds: 10 });
        await expect(store.get("a")).resolves.toEqual({
          data: { userId: "8" },
          expiresAt: 15_000,
        });
        await store.set("a", { userId: "9" });
        await expect(store.get("a")).resolves.toEqual(entry("9"));
      } finally {
        now.mockRestore();
      }
    });

    it("expires exactly at the ttl boundary", async () => {
      const { store } = handle,
        now = vi.spyOn(Date, "now").mockReturnValue(1000);
      try {
        await store.set("a", { userId: "7" }, { ttlSeconds: 2 });
        now.mockReturnValue(2999);
        await expect(store.get("a")).resolves.toEqual({
          data: { userId: "7" },
          expiresAt: 3000,
        });
        now.mockReturnValue(3000);
        await expect(store.get("a")).resolves.toBeUndefined();
      } finally {
        now.mockRestore();
      }
    });

    it("removes an expired value permanently", async () => {
      const { store } = handle,
        now = vi.spyOn(Date, "now").mockReturnValue(1000);
      try {
        await store.set("a", { userId: "7" }, { ttlSeconds: 1 });
        now.mockReturnValue(2000);
        await expect(store.get("a")).resolves.toBeUndefined();
        now.mockReturnValue(1000);
        await expect(store.get("a")).resolves.toBeUndefined();
      } finally {
        now.mockRestore();
      }
    });

    it("replaces the expiry when a value is overwritten", async () => {
      const { store } = handle;
      await store.set("a", { userId: "7" }, { ttlSeconds: 0 });
      await store.set("a", { userId: "8" });
      await expect(store.get("a")).resolves.toEqual(entry("8"));
      await store.set("a", { userId: "9" }, { ttlSeconds: 0 });
      await expect(store.get("a")).resolves.toBeUndefined();
    });

    it("deleting an unknown id does not fail", async () => {
      const { store } = handle;
      await expect(store.delete("missing")).resolves.toBeUndefined();
      await expect(store.get("missing")).resolves.toBeUndefined();
    });
  });
}
