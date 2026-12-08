const registryKey = Symbol.for("kamski.sharedState");

type SharedStateHost = Record<symbol, Map<string, unknown> | undefined>;

export function sharedState<T>(name: string, create: () => T): T {
  if (typeof window === "undefined") {
    return create();
  }
  const host = globalThis as unknown as SharedStateHost;
  let registry = host[registryKey];
  if (registry === undefined) {
    registry = new Map<string>();
    host[registryKey] = registry;
  }
  if (registry.has(name)) {
    return registry.get(name) as T;
  }
  const value = create();
  registry.set(name, value);
  return value;
}
