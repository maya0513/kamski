import { defineServer } from "@kamski-js/frontend";

export interface AppCtx {
  greeting: string;
  token: string;
  users: Map<string, { id: string; name: string }>;
}

export function createCtx(env?: { GREETING?: string }): AppCtx {
  return {
    greeting: env?.GREETING ?? "hello from ctx",
    token: "secret-token",
    users: new Map([["7", { id: "7", name: "Ada" }]]),
  };
}

export default defineServer<AppCtx>({ createCtx });
