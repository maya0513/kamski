import { defineServer } from "@kamski-js/frontend";

import { marker } from "./lib/kernel.ts";

export interface AppCtx {
  marker: string;
}

export function createCtx(): AppCtx {
  return { marker };
}

export default defineServer<AppCtx>({ createCtx });
