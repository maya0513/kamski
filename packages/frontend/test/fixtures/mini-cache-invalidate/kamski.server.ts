export interface AppCtx {
  count: number;
}

export function createCtx(): AppCtx {
  return { count: 0 };
}
