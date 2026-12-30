export type StoreScope = "host" | "process" | "shared";

export function isStoreScope(value: unknown): value is StoreScope {
  return value === "process" || value === "host" || value === "shared";
}

export function assertStoreScope(value: unknown, where: string): StoreScope {
  if (!isStoreScope(value)) {
    throw new TypeError(`${where} must declare scope "process", "host", or "shared"`);
  }
  return value;
}

export function declaredStoreScope(
  options: { scope?: unknown } | undefined,
  where: string,
): StoreScope {
  return assertStoreScope(options?.scope, where);
}

export function assertResolvedStoreScope(
  where: string,
  declared: StoreScope,
  store: unknown,
): void {
  const scope: unknown =
    typeof store === "object" && store !== null ? Reflect.get(store, "scope") : undefined;
  if (scope !== declared) {
    const shown = typeof scope === "string" && isStoreScope(scope) ? `"${scope}"` : "undefined";
    throw new Error(
      `${where} declares scope "${declared}" but the store it resolves to declares scope ${shown}: declare the scope the store actually has`,
    );
  }
}

interface GuardedStore {
  kind: string;
  scope: StoreScope;
  where: string;
}

const guarded = new Map<string, GuardedStore>();
let workersRuntime = false;

function guardError(stores: readonly GuardedStore[]): Error {
  const parts = stores.map(
    (store) => `${store.where} uses ${/^[aeiou]/u.test(store.kind) ? "an" : "a"} ${store.kind}`,
  );
  return new Error(
    `this worker cannot start: ${parts.join("; ")} with scope "process": use a shared store on Workers`,
  );
}

export function registerGuardedStore(kind: string, where: string, scope: StoreScope): void {
  const entry = { kind, scope, where };
  guarded.set(`${kind}\0${where}`, entry);
  if (workersRuntime && scope === "process") {
    throw guardError([entry]);
  }
}

export function markWorkersRuntime(): void {
  workersRuntime = true;
  const processStores = [...guarded.values()].filter((store) => store.scope === "process");
  if (processStores.length > 0) {
    throw guardError(processStores);
  }
}

export function isWorkersRuntime(): boolean {
  return workersRuntime;
}

export function resetStoreScopeGuard(): void {
  guarded.clear();
  workersRuntime = false;
}
