import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "vite-plus/test";
import { createD1MailOutboxStore, createD1PasswordResetStore } from "./account-stores-d1.ts";
import {
  createSqliteMailOutboxStore,
  createSqlitePasswordResetStore,
} from "./account-stores-sqlite.ts";
import {
  accountCredentials as credentials,
  d1AccountStores,
  sqliteAccountStores,
} from "./account-stores.test-helpers.ts";
import { createD1Compat } from "./d1-compat.test-helpers.ts";
import {
  createMemoryMailOutboxStore,
  relayMailOutbox,
  type MailOutboxMessage,
  type MailOutboxPolicy,
  type MailOutboxStore,
} from "./mail-outbox-store.ts";
import type { PasswordResetStore } from "./password-reset-store.ts";
import { createSqliteDriver } from "./sqlite-driver.ts";

const policy: MailOutboxPolicy = {
  backoffBaseMs: 1000,
  backoffMaxMs: 10_000,
  bodyRetention: "clear-on-terminal",
  leaseMs: 5000,
  maxAttempts: 3,
};

function htmlMessage(key: string): MailOutboxMessage {
  return {
    body: `reset link ${key}`,
    html: `<p>reset link ${key}</p>`,
    idempotencyKey: key,
    recipient: "mina@example.com",
    subject: "Reset your password",
  };
}

describe("memory mail outbox html", () => {
  it("relays the html alternative beside the text body and clears both", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(htmlMessage("a"), 0);
    await store.insertIfAbsent(
      {
        body: "reset link b",
        idempotencyKey: "b",
        recipient: "mina@example.com",
        subject: "Reset your password",
      },
      0,
    );
    expect((await store.list()).map((entry) => entry.html)).toEqual(["<p>reset link a</p>", null]);
    const sent: MailOutboxMessage[] = [];
    const result = await relayMailOutbox(
      store,
      async (message) => {
        sent.push(message);
      },
      policy,
      { now: 0 },
    );
    expect(result).toMatchObject({ attempted: 2, sent: 2 });
    expect(sent[0]).toEqual(htmlMessage("a"));
    expect(sent[1]).not.toHaveProperty("html");
    expect((await store.list()).map((entry) => [entry.body, entry.html])).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  it("rejects an html alternative that is not a non-empty string", async () => {
    const store = createMemoryMailOutboxStore();
    await Promise.all(
      ["", 7, null].map(async (html) => {
        await expect(
          store.insertIfAbsent({ ...htmlMessage("a"), html: html as never }, 0),
        ).rejects.toThrow("mail outbox message html must be a non-empty string");
      }),
    );
    expect(await store.list()).toEqual([]);
  });

  it("clears the html with the body on cancellation and keeps both under retain", async () => {
    const cancelled = createMemoryMailOutboxStore();
    await cancelled.insertIfAbsent(htmlMessage("a"), 0);
    expect(await cancelled.cancelPending("a", true, 0)).toBe(true);
    expect((await cancelled.list())[0]).toMatchObject({ body: null, html: null });
    const retained = createMemoryMailOutboxStore();
    await retained.insertIfAbsent(htmlMessage("a"), 0);
    await relayMailOutbox(
      retained,
      async () => {},
      { ...policy, bodyRetention: "retain" },
      {
        now: 0,
      },
    );
    expect((await retained.list())[0]).toMatchObject({
      body: "reset link a",
      html: "<p>reset link a</p>",
      status: "sent",
    });
  });
});

for (const [name, make] of [
  ["sqlite", sqliteAccountStores],
  ["d1", d1AccountStores],
] as const) {
  describe(`${name} mail outbox html`, () => {
    it("claims and relays the html alternative and clears both bodies", async () => {
      const stores = make();
      try {
        await stores.outbox.insertIfAbsent(htmlMessage("a"), 100);
        const { claimed } = await stores.outbox.claimDue(100, 10, 5000);
        expect(claimed[0]?.entry).toMatchObject({
          body: "reset link a",
          html: "<p>reset link a</p>",
        });
        const [entry] = claimed as [(typeof claimed)[number]];
        expect(
          await stores.outbox.completeClaim(
            entry.entry.id,
            entry.leaseToken,
            { kind: "sent" },
            true,
            200,
          ),
        ).toBe(true);
        expect((await stores.outbox.list())[0]).toMatchObject({
          body: null,
          html: null,
          status: "sent",
        });
        await stores.outbox.insertIfAbsent(htmlMessage("b"), 100);
        const send = vi.fn(async () => {});
        expect(await relayMailOutbox(stores.outbox, send, policy, { now: 100 })).toMatchObject({
          sent: 1,
        });
        expect(send).toHaveBeenCalledWith(htmlMessage("b"));
        expect((await stores.outbox.list())[1]).toMatchObject({ body: null, html: null });
      } finally {
        stores.close();
      }
    });

    it("enqueues the html alternative atomically with a password reset issue", async () => {
      const stores = make();
      try {
        await stores.reset.issueReplacingPreviousAndEnqueueingMailAtomically({
          expiresAt: 31_000,
          mail: htmlMessage("mail-1"),
          now: 1000,
          tokenHash: "hash-1",
          userId: "u-mina",
        });
        expect((await stores.outbox.list())[0]).toMatchObject({
          body: "reset link mail-1",
          html: "<p>reset link mail-1</p>",
          status: "pending",
        });
      } finally {
        stores.close();
      }
    });

    it("quarantines a due row whose html is corrupt", async () => {
      const stores = make();
      try {
        await stores.outbox.insertIfAbsent(htmlMessage("poison"), 0);
        await stores.outbox.insertIfAbsent(htmlMessage("fine"), 0);
        stores.corruptOutboxHtml("poison");
        const claim = await stores.outbox.claimDue(0, 10, 5000);
        expect(claim.claimed.map((item) => item.entry.idempotencyKey)).toEqual(["fine"]);
        expect(claim.corrupt).toHaveLength(1);
        expect(claim.corrupt[0]).toContain("is corrupt: html does not match the table schema");
        expect(await stores.outbox.claimDue(5000, 10, 5000)).toMatchObject({ corrupt: [] });
      } finally {
        stores.close();
      }
    });
  });
}

function seedVersionOne(raw: DatabaseSync): void {
  raw.exec("CREATE TABLE kamski_schema_versions (name TEXT PRIMARY KEY, version INTEGER NOT NULL)");
  raw.exec(
    "CREATE TABLE kamski_mail_outbox (id TEXT PRIMARY KEY, idempotency_key TEXT NOT NULL UNIQUE, recipient TEXT NOT NULL, subject TEXT NOT NULL, body TEXT, status TEXT NOT NULL, attempts INTEGER NOT NULL, created_at INTEGER NOT NULL, next_attempt_at INTEGER, lease_token TEXT, lease_expires_at INTEGER, sent_at INTEGER, last_error TEXT)",
  );
  raw.exec("CREATE INDEX kamski_mail_outbox_due ON kamski_mail_outbox (status, next_attempt_at)");
  raw.exec(
    "CREATE TABLE kamski_password_reset_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL, used_at INTEGER, claim_id TEXT)",
  );
  raw.exec(
    "CREATE TABLE user_credentials (user_id TEXT PRIMARY KEY, password_hash TEXT NOT NULL, auth_version INTEGER NOT NULL)",
  );
  raw
    .prepare("INSERT INTO kamski_schema_versions (name, version) VALUES (?, 1), (?, 1)")
    .run("mail_outbox", "password_reset");
  raw
    .prepare(
      "INSERT INTO kamski_mail_outbox (id, idempotency_key, recipient, subject, body, status, attempts, created_at, next_attempt_at) VALUES (?, ?, ?, ?, ?, 'pending', 0, ?, ?)",
    )
    .run("entry-old", "old", "mina@example.com", "Reset your password", "reset link old", 100, 100);
}

async function issueHtmlReset(reset: PasswordResetStore): Promise<void> {
  await reset.issueReplacingPreviousAndEnqueueingMailAtomically({
    expiresAt: 31_000,
    mail: htmlMessage("mail-1"),
    now: 1000,
    tokenHash: "hash-1",
    userId: "u-mina",
  });
}

async function expectMigratedDelivery(outbox: MailOutboxStore): Promise<void> {
  const sent: MailOutboxMessage[] = [];
  const result = await relayMailOutbox(
    outbox,
    async (message) => {
      sent.push(message);
    },
    policy,
    { now: 1000 },
  );
  expect(result).toMatchObject({ attempted: 2, sent: 2 });
  expect(sent[0]).toMatchObject({ body: "reset link old", idempotencyKey: "old" });
  expect(sent[0]).not.toHaveProperty("html");
  expect(sent[1]).toEqual(htmlMessage("mail-1"));
  expect((await outbox.list()).map((entry) => [entry.body, entry.html])).toEqual([
    [null, null],
    [null, null],
  ]);
}

describe("mail outbox html migration from version 1", () => {
  it("migrates a sqlite database when the reset store runs first", async () => {
    const raw = new DatabaseSync(":memory:"),
      driver = createSqliteDriver(raw, "process");
    seedVersionOne(raw);
    await issueHtmlReset(createSqlitePasswordResetStore({ credentials, driver }));
    const outbox = createSqliteMailOutboxStore({ driver });
    expect((await outbox.list()).map((entry) => entry.html)).toEqual([
      null,
      "<p>reset link mail-1</p>",
    ]);
    await expectMigratedDelivery(outbox);
    raw.close();
  });

  it("migrates a sqlite database when the outbox store runs first", async () => {
    const raw = new DatabaseSync(":memory:"),
      driver = createSqliteDriver(raw, "process");
    seedVersionOne(raw);
    const outbox = createSqliteMailOutboxStore({ driver });
    expect((await outbox.list()).map((entry) => entry.html)).toEqual([null]);
    await issueHtmlReset(createSqlitePasswordResetStore({ credentials, driver }));
    await expectMigratedDelivery(outbox);
    raw.close();
  });

  it("migrates a d1 database when the reset store runs first", async () => {
    const compat = createD1Compat();
    seedVersionOne(compat.raw);
    await issueHtmlReset(createD1PasswordResetStore(compat.db, { credentials }));
    const outbox = createD1MailOutboxStore(compat.db);
    expect((await outbox.list()).map((entry) => entry.html)).toEqual([
      null,
      "<p>reset link mail-1</p>",
    ]);
    await expectMigratedDelivery(outbox);
    compat.close();
  });

  it("migrates a d1 database when the outbox store runs first", async () => {
    const compat = createD1Compat();
    seedVersionOne(compat.raw);
    const outbox = createD1MailOutboxStore(compat.db);
    expect((await outbox.list()).map((entry) => entry.html)).toEqual([null]);
    await issueHtmlReset(createD1PasswordResetStore(compat.db, { credentials }));
    await expectMigratedDelivery(outbox);
    compat.close();
  });
});
