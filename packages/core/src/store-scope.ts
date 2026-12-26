import { isRecord } from "./record.ts";

export type StoreScope = "host" | "process" | "shared";

export function isStoreScope(value: unknown): value is StoreScope {
  return value === "process" || value === "host" || value === "shared";
}

export function assertStoreScope(value: unknown, subject: string): StoreScope {
  if (!isStoreScope(value)) {
    throw new TypeError(
      `${subject} must declare scope "process", "host", or "shared" naming how widely its state is shared: "process" for state inside one process such as a memory store, "host" for state on one machine such as a SQLite file or a file store, and "shared" for state shared across machines such as D1, KV, or R2; declare the scope the implementation actually has`,
    );
  }
  return value;
}

export function declaredStoreScope(options: unknown, subject: string): StoreScope {
  return assertStoreScope(isRecord(options) ? options.scope : undefined, subject);
}

export function assertResolvedStoreScope(
  subject: string,
  declared: StoreScope,
  store: unknown,
): void {
  const actual: unknown = isRecord(store) ? store.scope : undefined;
  if (actual !== declared) {
    throw new TypeError(
      `${subject} declares scope "${declared}" but the store it resolves to declares scope ${typeof actual === "string" ? JSON.stringify(actual) : "undefined"}: declare the scope of the store init returns, so the declaration names the state sharing the app actually gets`,
    );
  }
}

export type GuardedStoreKind = "endpoint idempotency store" | "rate limit store" | "session store";

interface GuardedStore {
  kind: GuardedStoreKind;
  label: string;
  scope: StoreScope;
}

const guardedStores = new Map<string, GuardedStore>();

let workersRuntime = false;

function workersStoreError(stores: readonly GuardedStore[]): Error {
  const named = stores
    .map(
      (store) => `${store.label} uses ${/^[aeiou]/u.test(store.kind) ? "an" : "a"} ${store.kind}`,
    )
    .join("; ");
  return new Error(
    `this worker cannot start: ${named} with scope "process", so each Workers isolate would keep its own state and the declared behavior would silently weaken; use a "shared" store on Workers, such as the D1 implementation, or run this app as a single Node process`,
  );
}

export function registerGuardedStore(
  kind: GuardedStoreKind,
  label: string,
  scope: StoreScope,
): void {
  const store: GuardedStore = { kind, label, scope };
  guardedStores.set(`${kind}\0${label}`, store);
  if (workersRuntime && scope === "process") {
    throw workersStoreError([store]);
  }
}

export function markWorkersRuntime(): void {
  workersRuntime = true;
  const offenders = [...guardedStores.values()].filter((store) => store.scope === "process");
  if (offenders.length > 0) {
    throw workersStoreError(offenders);
  }
}

export function resetStoreScopeGuard(): void {
  guardedStores.clear();
  workersRuntime = false;
}
