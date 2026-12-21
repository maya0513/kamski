import { defineDeferred } from "@kamski-js/core";
import { isRecord } from "@kamski-js/core/internal";
import type {
  ClaimedMailOutboxEntry,
  MailOutboxAtomicity,
  MailOutboxEntry,
  MailOutboxInsertResult,
  MailOutboxStore,
} from "./mail-outbox-store.ts";

export interface DeferredMailOutboxStore {
  bind(env: unknown): void;
  store: MailOutboxStore;
}

export function defineDeferredMailOutboxStore(
  init: (env: unknown) => MailOutboxStore,
  options: { atomicity: MailOutboxAtomicity },
): DeferredMailOutboxStore {
  const declared: unknown = options,
    atomicity: unknown = isRecord(declared) ? declared.atomicity : undefined;
  if (atomicity !== "transactional" && atomicity !== "single-process") {
    throw new TypeError(
      'defineDeferredMailOutboxStore must declare atomicity "transactional" or "single-process" matching the store init returns',
    );
  }
  const deferred = defineDeferred(init);
  return {
    bind: (env: unknown): void => {
      deferred.bind(env);
    },
    store: {
      atomicity,
      cancelPending: async (idempotencyKey, clearBody, now): Promise<boolean> =>
        deferred.get().cancelPending(idempotencyKey, clearBody, now),
      claimDue: async (now, limit, leaseMs): Promise<ClaimedMailOutboxEntry[]> =>
        deferred.get().claimDue(now, limit, leaseMs),
      completeClaim: async (id, leaseToken, outcome, clearBody, now): Promise<boolean> =>
        deferred.get().completeClaim(id, leaseToken, outcome, clearBody, now),
      insertIfAbsent: async (message, now): Promise<MailOutboxInsertResult> =>
        deferred.get().insertIfAbsent(message, now),
      list: async (): Promise<MailOutboxEntry[]> => deferred.get().list(),
      requeue: async (idempotencyKey, now): Promise<boolean> =>
        deferred.get().requeue(idempotencyKey, now),
    },
  };
}
