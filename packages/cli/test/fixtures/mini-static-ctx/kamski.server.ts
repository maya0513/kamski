import { defineServer } from "@kamski-js/frontend";

export interface AppCtx {
  names: string[];
}

export function createCtx(): AppCtx {
  return { names: ["ada", "grace"] };
}

export default defineServer<AppCtx>({ createCtx });
