export interface AppCtx {
  counter: { count: number };
}

export function createCtx(): AppCtx {
  return { counter: { count: 0 } };
}

export function pageCacheStore(): never {
  throw new Error("the declared page cache store factory was resolved");
}
