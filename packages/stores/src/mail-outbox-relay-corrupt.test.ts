import { describe, expect, it, vi } from "vite-plus/test";
import {
  createMemoryMailOutboxStore,
  relayMailOutbox,
  type MailOutboxMessage,
  type MailOutboxPolicy,
} from "./mail-outbox-store.ts";

const policy: MailOutboxPolicy = {
  backoffBaseMs: 1000,
  backoffMaxMs: 10_000,
  bodyRetention: "clear-on-terminal",
  leaseMs: 5000,
  maxAttempts: 3,
};

function message(key: string): MailOutboxMessage {
  return {
    body: `body-${key}`,
    idempotencyKey: key,
    recipient: "mina@example.com",
    subject: "Hello",
  };
}

describe("relayMailOutbox corrupt rows", () => {
  it("delivers the rest of the claim before throwing for quarantined corrupt rows", async () => {
    const store = createMemoryMailOutboxStore();
    await store.insertIfAbsent(message("a"), 0);
    const send = vi.fn(async () => {});
    const claiming = {
      ...store,
      claimDue: async (now: number, limit: number, leaseMs: number) => {
        const claim = await store.claimDue(now, limit, leaseMs);
        return {
          claimed: claim.claimed,
          corrupt: [
            'mail outbox row (id "entry-9", idempotencyKey "poison") is corrupt: subject does not match the table schema; fix or delete that row in kamski_mail_outbox, then retry',
          ],
        };
      },
    };
    await expect(relayMailOutbox(claiming, send, policy, { now: 0 })).rejects.toThrow(
      "mail outbox relay quarantined 1 corrupt row(s) as dead letters and processed the rest of the claim (1 sent, 0 cancelled, 0 failed, 0 dead, 0 lease-lost)",
    );
    await expect(
      relayMailOutbox(
        {
          ...claiming,
          claimDue: async () => ({
            claimed: [],
            corrupt: ["row x is corrupt", "row y is corrupt"],
          }),
        },
        send,
        policy,
        { now: 0 },
      ),
    ).rejects.toThrow(
      "mail outbox relay quarantined 2 corrupt row(s) as dead letters and processed the rest of the claim (0 sent, 0 cancelled, 0 failed, 0 dead, 0 lease-lost): row x is corrupt; row y is corrupt",
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect((await store.list())[0]).toMatchObject({ status: "sent" });
  });
});
