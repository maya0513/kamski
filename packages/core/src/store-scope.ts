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
