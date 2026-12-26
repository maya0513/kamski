import { describe, expect, it } from "vite-plus/test";
import {
  accountMail as mail,
  d1AccountStores,
  sqliteAccountStores,
} from "./account-stores.test-helpers.ts";
import { defineMailOutboxPolicy, relayMailOutbox } from "./mail-outbox-store.ts";

for (const [name, make] of [
  ["sqlite", sqliteAccountStores],
  ["d1", d1AccountStores],
] as const) {
  describe(`${name} mail outbox corrupt rows`, () => {
    it("quarantines a corrupt due row and still relays the readable mail", async () => {
      const stores = make();
      try {
        const poison = await stores.outbox.insertIfAbsent(mail("poison"), 0);
        await stores.outbox.insertIfAbsent(mail("good"), 0);
        stores.corruptOutboxSubject("poison");
        const policy = defineMailOutboxPolicy({
          backoffBaseMs: 1000,
          backoffMaxMs: 4000,
          bodyRetention: "clear-on-terminal",
          leaseMs: 5000,
          maxAttempts: 3,
        });
        const sent: string[] = [];
        await expect(
          relayMailOutbox(
            stores.outbox,
            async (message) => {
              sent.push(message.idempotencyKey);
            },
            policy,
            { now: 0 },
          ),
        ).rejects.toThrow(
          `mail outbox row (id "${poison.id}", idempotencyKey "poison", rowId 1) is corrupt: subject does not match the table schema; fix or delete that row in kamski_mail_outbox, then retry`,
        );
        expect(sent).toEqual(["good"]);
        await expect(stores.outbox.list()).rejects.toThrow('idempotencyKey "poison"');
        const next = await relayMailOutbox(stores.outbox, async () => {}, policy, { now: 0 });
        expect(next).toMatchObject({ attempted: 0, corrupt: 0, sent: 0 });
      } finally {
        stores.close();
      }
    });
  });
}
