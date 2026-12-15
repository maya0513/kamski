export function requestRegistry<T>(name: string): WeakMap<Request, T> {
  const key = Symbol.for(name);
  const host = globalThis as Record<symbol, WeakMap<Request, T> | undefined>;
  let registry = host[key];
  if (registry === undefined) {
    registry = new WeakMap<Request, T>();
    host[key] = registry;
  }
  return registry;
}
