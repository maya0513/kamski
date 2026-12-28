export function requestRegistry<Value>(key: symbol): WeakMap<Request, Value> {
  const host = globalThis as Record<symbol, WeakMap<Request, Value> | undefined>;
  host[key] ??= new WeakMap<Request, Value>();
  return host[key];
}
