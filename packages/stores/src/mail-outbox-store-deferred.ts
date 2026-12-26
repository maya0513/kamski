import { defineDeferred, type StoreScope } from "@kamski-js/core";
import { assertResolvedStoreScope, declaredStoreScope, isRecord } from "@kamski-js/core/internal";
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
  options: { atomicity: MailOutboxAtomicity; scope: StoreScope },
): DeferredMailOutboxStore {
  const declared: unknown = options,
    atomicity: unknown = isRecord(declared) ? declared.atomicity : undefined;
  if (atomicity !== "transactional" && atomicity !== "single-process") {
    throw new TypeError(
      'defineDeferredMailOutboxStore must declare atomicity "transactional" or "single-process" matching the store init returns',
    );
  }
  const scope = declaredStoreScope(options, "defineDeferredMailOutboxStore");
  const deferred = defineDeferred((env) => {
    const resolved = init(env);
    assertResolvedStoreScope("defineDeferredMailOutboxStore", scope, resolved);
    if (resolved.atomicity !== atomicity) {
      throw new TypeError(
        `defineDeferredMailOutboxStore declares atomicity "${atomicity}" but the store it resolves to declares atomicity ${JSON.stringify(resolved.atomicity)}: declare the atomicity of the store init returns`,
      );
    }
    return resolved;
  });
  return {
    bind: (env: unknown): void => {
      deferred.bind(env);
    },
    store: {
      atomicity,
      scope,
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
