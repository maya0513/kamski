import { defineServer } from "@kamski-js/frontend";

export interface AppCtx {
  approaches: string[];
}

export function createCtx(): AppCtx {
  return { approaches: ["CSS Modules", "vanilla-extract", "Panda CSS", "StyleX"] };
}

export default defineServer<AppCtx>({ createCtx });
