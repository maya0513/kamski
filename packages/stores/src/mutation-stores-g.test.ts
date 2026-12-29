import { describe, expect, it } from "vite-plus/test";
import type { R2BucketLike } from "@kamski-js/core";
import {
  createMemoryMailOutboxStore,
  relayMailOutbox,
  type MailOutboxPolicy,
} from "./mail-outbox-store.ts";
import { assertObjectKey, createMemoryObjectStore } from "./object-store.ts";
import { createR2ObjectStore } from "./object-store-r2.ts";

const message = {
  body: "reset link",
  idempotencyKey: "key-1",
  recipient: "mina@example.com",
  subject: "Reset your password",
};

const bucketWith = (truncated: boolean, cursor: string | undefined): R2BucketLike =>
  ({
    delete: async () => undefined,
    get: async () => null,
    head: async () => null,
    list: async () => ({ cursor, objects: [], truncated }),
    put: async () => null,
  }) as R2BucketLike;

describe("mail outbox survivor edges", () => {
  it("does not claim a cancelled entry that still has a due next attempt", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message, 0);
    await expect(store.cancelPending("key-1", false, 0)).resolves.toBe(true);
    await expect(store.claimDue(0, 10, 1000)).resolves.toEqual({ claimed: [], corrupt: [] });
  });

  it("refuses to complete a claim at the exact lease expiry instant", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message, 0);
    const { claimed } = await store.claimDue(0, 1, 1000);
    const [claim] = claimed;
    await expect(
      store.completeClaim(
        claim?.entry.id ?? "",
        claim?.leaseToken ?? "",
        { kind: "sent" },
        false,
        1000,
      ),
    ).resolves.toBe(false);
  });

  it("retains the body of a guard-cancelled entry under the retain policy", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message, 0);
    const policy: MailOutboxPolicy = {
      backoffBaseMs: 1000,
      backoffMaxMs: 10_000,
      bodyRetention: "retain",
      leaseMs: 5000,
      maxAttempts: 3,
    };
    const result = await relayMailOutbox(store, async () => undefined, policy, {
      guard: () => "cancel",
      now: 0,
    });
    expect(result.cancelled).toBe(1);
    expect((await store.list())[0]).toMatchObject({ body: "reset link", status: "cancelled" });
  });
});

describe("object store survivor edges", () => {
  it("rejects keys containing control characters 31 and 127", () => {
    expect(() => assertObjectKey("a\u001Fb")).toThrow("object key must be a relative path");
    expect(() => assertObjectKey("a\u007Fb")).toThrow("object key must be a relative path");
  });

  it("returns stored metadata from head and get", async () => {
    const store = createMemoryObjectStore();
    await store.put("a.txt", "hello", { metadata: { owner: "mina" } });
    await expect(store.head("a.txt")).resolves.toMatchObject({ metadata: { owner: "mina" } });
    const got = await store.get("a.txt");
    expect(got?.object.metadata).toEqual({ owner: "mina" });
  });

  it("keeps maxEntries objects and refreshes eviction order on re-put", async () => {
    const store = createMemoryObjectStore({ maxEntries: 2 });
    await store.put("a", "1");
    await store.put("b", "2");
    await expect(store.head("a")).resolves.not.toBeNull();
    await store.put("a", "3");
    await store.put("c", "4");
    await expect(store.head("a")).resolves.not.toBeNull();
    await expect(store.head("b")).resolves.toBeNull();
    await expect(store.head("c")).resolves.not.toBeNull();
  });

  it("includes the r2 list cursor only when truncated with a cursor", async () => {
    await expect(createR2ObjectStore(bucketWith(false, "next")).list()).resolves.toEqual({
      objects: [],
      truncated: false,
    });
    const truncated = await createR2ObjectStore(bucketWith(true, undefined)).list();
    expect(truncated).toEqual({ objects: [], truncated: true });
    expect(Object.hasOwn(truncated, "cursor")).toBe(false);
    await expect(createR2ObjectStore(bucketWith(true, "next")).list()).resolves.toEqual({
      cursor: "next",
      objects: [],
      truncated: true,
    });
  });
});
