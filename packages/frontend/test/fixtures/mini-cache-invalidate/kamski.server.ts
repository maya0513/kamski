export interface AppCtx {
  counter: { count: number };
}

export function createCtx(): AppCtx {
  return { counter: { count: 0 } };
}
