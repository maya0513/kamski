import { d1Binding } from "@kamski-js/backend";
import { defineDeferredMailOutboxStore, type MailOutboxStore } from "@kamski-js/stores";
import { createD1MailOutboxStore } from "@kamski-js/stores/d1";

const deferred = defineDeferredMailOutboxStore(
  (env) => createD1MailOutboxStore(d1Binding(env, "DB")),
  { atomicity: "transactional", scope: "shared" },
);

export function createMailOutbox(): MailOutboxStore {
  return deferred.store;
}

export function bindMailOutboxEnv(env: unknown, options?: { production?: boolean }): void {
  deferred.bind(env, options);
}
