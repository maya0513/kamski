import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vite-plus/test";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import {
  createD1JobDedupeStore,
  createD1MailOutboxStore,
  createD1PageCacheStore,
  createD1PasswordResetStore,
  createD1RateLimitStore,
  createD1SessionStore,
} from "./d1.ts";
import { fakeKv } from "./fake-kv.test-helpers.ts";
import {
  assertAuthStateStore,
  assertMailOutboxStore,
  assertPasswordResetStore,
  assertSessionStore,
  createMemoryAuthStateStore,
  createMemoryMailOutboxStore,
  createMemoryObjectStore,
  createMemoryPageCacheStore,
  createMemoryRateLimitStore,
  createMemorySessionStore,
  defineDeferredAuthStateStore,
  defineDeferredMailOutboxStore,
  defineDeferredRateLimitStore,
} from "./index.ts";
import { createKvAuthStateStore, createKvPageCacheStore } from "./kv.ts";
import { createFileObjectStore } from "./node.ts";
import {
  assertPageCacheStoreDeclaration,
  createPrefixedPageCacheStore,
  resolvePageCacheStore,
} from "./page-cache-declaration.ts";
import { createR2ObjectStore } from "./r2.ts";
import {
  createSqliteDriver,
  createSqliteJobDedupeStore,
  createSqliteMailOutboxStore,
  createSqlitePageCacheStore,
  createSqlitePasswordResetStore,
  createSqliteRateLimitStore,
  createSqliteSessionStore,
  openSqliteDriver,
} from "./sqlite.ts";
import { sqliteStoreScope } from "./sqlite-scope.ts";

const credentials = {
  epochColumn: "epoch",
  initialEpoch: 0,
  passwordHashColumn: "password_hash",
  table: "users",
  userIdColumn: "id",
};

describe("store scope declarations", () => {
  it("declares memory stores as process scope", () => {
    expect(createMemorySessionStore().scope).toBe("process");
    expect(createMemoryRateLimitStore().scope).toBe("process");
    expect(createMemoryAuthStateStore().scope).toBe("process");
    expect(createMemoryPageCacheStore().scope).toBe("process");
    expect(createMemoryMailOutboxStore().scope).toBe("process");
    expect(createMemoryObjectStore().scope).toBe("process");
  });

  it("declares D1, KV, and R2 stores as shared scope", () => {
    const { db } = createD1Compat();
    expect(createD1SessionStore(db).scope).toBe("shared");
    expect(createD1RateLimitStore(db).scope).toBe("shared");
    expect(createD1PageCacheStore(db).scope).toBe("shared");
    expect(createD1JobDedupeStore(db).scope).toBe("shared");
    expect(createD1MailOutboxStore(db).scope).toBe("shared");
    expect(createD1PasswordResetStore(db, { credentials }).scope).toBe("shared");
    const { kv } = fakeKv();
    expect(createKvAuthStateStore(kv).scope).toBe("shared");
    expect(createKvPageCacheStore(kv).scope).toBe("shared");
    expect(
      createR2ObjectStore({
        delete: async () => {},
        get: async () => null,
        head: async () => null,
        list: async () => ({ objects: [], truncated: false }),
        put: async () => null,
      }).scope,
    ).toBe("shared");
  });

  it("declares SQLite file stores as host scope and in-memory ones as process scope", () => {
    const dir = mkdtempSync(join(tmpdir(), "kamski-scope-"));
    try {
      const path = join(dir, "app.db");
      const stores = [
        createSqliteSessionStore({ path }),
        createSqliteRateLimitStore({ path }),
        createSqlitePageCacheStore({ path }),
        createSqliteJobDedupeStore({ path }),
        createSqliteMailOutboxStore({ path }),
        createSqlitePasswordResetStore({ credentials, path }),
      ];
      for (const store of stores) {
        expect(store.scope).toBe("host");
        store.close();
      }
      const memory = createSqliteSessionStore({ path: ":memory:" });
      expect(memory.scope).toBe("process");
      memory.close();
      expect(createFileObjectStore({ directory: dir }).scope).toBe("host");
    } finally {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  it("derives the SQLite scope from the database path", () => {
    expect(sqliteStoreScope(":memory:")).toBe("process");
    expect(sqliteStoreScope("file::memory:")).toBe("process");
    expect(sqliteStoreScope("file::memory:?cache=shared")).toBe("process");
    expect(sqliteStoreScope("file:app.db?mode=memory")).toBe("process");
    expect(sqliteStoreScope("file:app.db?cache=shared&mode=memory")).toBe("process");
    expect(sqliteStoreScope("/tmp/app.db")).toBe("host");
    expect(sqliteStoreScope("app.db")).toBe("host");
    expect(sqliteStoreScope("file:app.db")).toBe("host");
    expect(sqliteStoreScope("file:app.db?cache=shared")).toBe("host");
    expect(sqliteStoreScope("file::memory")).toBe("host");
    expect(sqliteStoreScope("xfile::memory:")).toBe("host");
    expect(sqliteStoreScope(":memory:extra")).toBe("host");
  });

  it("declares the driver scope from its database and rejects an undeclared one", () => {
    const memory = openSqliteDriver(":memory:");
    expect(memory.scope).toBe("process");
    memory.close();
    const db = new DatabaseSync(":memory:");
    expect(createSqliteDriver(db, "process").scope).toBe("process");
    expect(() => createSqliteDriver(db, "shared" as never)).toThrow(
      'createSqliteDriver must declare scope "process"',
    );
    expect(() => createSqliteDriver(db, undefined as never)).toThrow(TypeError);
    db.close();
    const driver = createSqliteDriver(new DatabaseSync(":memory:"), "process");
    const outbox = createSqliteMailOutboxStore({ driver });
    expect(outbox.scope).toBe("process");
    outbox.close();
  });
});

describe("store scope rejection", () => {
  it("rejects stores without a scope declaration at the framework boundary", () => {
    const session = createMemorySessionStore();
    expect(assertSessionStore(session, "session manager store")).toBe(session);
    const { scope: _sessionScope, ...undeclaredSession } = session;
    expect(() => assertSessionStore(undeclaredSession, "session manager store")).toThrow(
      'session manager store must be a session store with get, set, and delete, declaring scope "process", "host", or "shared"',
    );
    expect(() => assertSessionStore(null, "session manager store")).toThrow(TypeError);
    const authState = createMemoryAuthStateStore();
    expect(assertAuthStateStore(authState, "oauth stateStore")).toBe(authState);
    const { scope: _authScope, ...undeclaredAuthState } = authState;
    expect(() => assertAuthStateStore(undeclaredAuthState, "oauth stateStore")).toThrow(
      "oauth stateStore must be an auth state store with put and take, declaring scope",
    );
    const outbox = createMemoryMailOutboxStore();
    const { scope: _outboxScope, ...undeclaredOutbox } = outbox;
    expect(() => assertMailOutboxStore(undeclaredOutbox)).toThrow(
      'mail outbox store must declare atomicity "transactional" or "single-process" and scope',
    );
    expect(() =>
      assertPasswordResetStore({
        atomicity: "transactional",
        issueReplacingPreviousAndEnqueueingMailAtomically: async () => {},
        redeemClaimingTokenUpdatingPasswordAndEpochAtomically: async () => ({ kind: "invalid" }),
      }),
    ).toThrow('password reset store must declare atomicity "transactional" and scope');
  });

  it("rejects a session or auth state store missing exactly one operation", () => {
    const session = createMemorySessionStore();
    for (const operation of ["get", "set", "delete"] as const) {
      expect(() =>
        assertSessionStore({ ...session, [operation]: undefined }, "session manager store"),
      ).toThrow("session manager store must be a session store with get, set, and delete");
      expect(() =>
        assertSessionStore({ ...session, [operation]: "yes" }, "session manager store"),
      ).toThrow(TypeError);
    }
    const authState = createMemoryAuthStateStore();
    for (const operation of ["put", "take"] as const) {
      expect(() =>
        assertAuthStateStore({ ...authState, [operation]: undefined }, "oauth stateStore"),
      ).toThrow("oauth stateStore must be an auth state store with put and take");
      expect(() =>
        assertAuthStateStore({ ...authState, [operation]: "yes" }, "oauth stateStore"),
      ).toThrow(TypeError);
    }
  });

  it("rejects a page cache store without a scope declaration", () => {
    const { scope: _scope, ...undeclared } = createMemoryPageCacheStore();
    expect(() => {
      assertPageCacheStoreDeclaration(undeclared);
    }).toThrow("pageCacheStore must be a page cache store");
    expect(() => resolvePageCacheStore(() => undeclared, undefined)).toThrow(
      "pageCacheStore must resolve to a page cache store",
    );
    expect(() => createPrefixedPageCacheStore(undeclared as never, "dev:")).toThrow(
      "createPrefixedPageCacheStore store must declare scope",
    );
    const prefixed = createPrefixedPageCacheStore(createMemoryPageCacheStore(), "dev:");
    expect(prefixed.scope).toBe("process");
  });

  it("requires the scope declaration on deferred stores and verifies the resolved store", () => {
    expect(() =>
      defineDeferredRateLimitStore(() => createMemoryRateLimitStore(), {} as never),
    ).toThrow("defineDeferredRateLimitStore must declare scope");
    expect(() =>
      defineDeferredAuthStateStore(() => createMemoryAuthStateStore(), {} as never),
    ).toThrow("defineDeferredAuthStateStore must declare scope");
    const rateLimit = defineDeferredRateLimitStore(() => createMemoryRateLimitStore(), {
      scope: "shared",
    });
    expect(rateLimit.store.scope).toBe("shared");
    expect(() => {
      rateLimit.bind({});
    }).toThrow(
      'defineDeferredRateLimitStore declares scope "shared" but the store it resolves to declares scope "process"',
    );
    const outbox = defineDeferredMailOutboxStore(() => createMemoryMailOutboxStore(), {
      atomicity: "transactional",
      scope: "process",
    });
    expect(() => {
      outbox.bind({});
    }).toThrow(
      'defineDeferredMailOutboxStore declares atomicity "transactional" but the store it resolves to declares atomicity "single-process"',
    );
    expect(() =>
      defineDeferredMailOutboxStore(() => createMemoryMailOutboxStore(), {
        atomicity: "single-process",
      } as never),
    ).toThrow("defineDeferredMailOutboxStore must declare scope");
    const authState = defineDeferredAuthStateStore(() => createMemoryAuthStateStore(), {
      scope: "shared",
    });
    expect(authState.store.scope).toBe("shared");
    expect(() => {
      authState.bind({});
    }).toThrow(
      'defineDeferredAuthStateStore declares scope "shared" but the store it resolves to declares scope "process"',
    );
    const scopedOutbox = defineDeferredMailOutboxStore(() => createMemoryMailOutboxStore(), {
      atomicity: "single-process",
      scope: "shared",
    });
    expect(scopedOutbox.store.scope).toBe("shared");
    expect(() => {
      scopedOutbox.bind({});
    }).toThrow(
      'defineDeferredMailOutboxStore declares scope "shared" but the store it resolves to declares scope "process"',
    );
  });
});
