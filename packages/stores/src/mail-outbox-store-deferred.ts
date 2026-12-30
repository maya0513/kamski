import { defineDeferred, type Deferred, type StoreScope } from "@kamski-js/core";
import { assertResolvedStoreScope, declaredStoreScope } from "@kamski-js/core/internal";
import type { MailOutboxStore } from "./mail-outbox-store.ts";

export interface DeferredMailOutboxStore {
  bind(env: unknown, options?: { production?: boolean }): void;
  store: MailOutboxStore;
}

export function defineDeferredMailOutboxStore(
  init: (env: unknown) => MailOutboxStore,
  options: {
    atomicity: "single-process" | "transactional";
    scope: StoreScope;
  },
): DeferredMailOutboxStore {
  const atomicity: unknown = (options as { atomicity?: unknown } | undefined)?.atomicity;
  if (atomicity !== "transactional" && atomicity !== "single-process") {
    throw new Error(
      'defineDeferredMailOutboxStore must declare atomicity "transactional" or "single-process"',
    );
  }
  const scope = declaredStoreScope(options, "defineDeferredMailOutboxStore");
  const deferred: Deferred<MailOutboxStore> = defineDeferred((env) => {
    const resolved = init(env);
    if (resolved.atomicity !== atomicity) {
      throw new Error(
        `defineDeferredMailOutboxStore declares atomicity "${atomicity}" but the store it resolves to declares atomicity "${resolved.atomicity}": declare the atomicity the store actually has`,
      );
    }
    assertResolvedStoreScope("defineDeferredMailOutboxStore", scope, resolved);
    return resolved;
  });
  return {
    bind: (env, bindOptions): void => {
      deferred.bind(env, bindOptions);
    },
    store: {
      atomicity,
      cancelPending: async (key, clearBody, now) =>
        deferred.get().cancelPending(key, clearBody, now),
      claimDue: async (now, limit, leaseMs) => deferred.get().claimDue(now, limit, leaseMs),
      completeClaim: async (id, leaseToken, outcome, clearBody, now) =>
        deferred.get().completeClaim(id, leaseToken, outcome, clearBody, now),
      insertIfAbsent: async (message, now) => deferred.get().insertIfAbsent(message, now),
      list: async () => deferred.get().list(),
      requeue: async (key, now) => deferred.get().requeue(key, now),
      scope,
    },
  };
}
