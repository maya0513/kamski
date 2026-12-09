export interface AppCtx {
  names: string[];
}

export function createCtx(): AppCtx {
  return { names: ["ada", "grace"] };
}
