export interface AppCtx {
  greeting: string;
  token: string;
  users: Map<string, { id: string; name: string }>;
}

export function createCtx(): AppCtx {
  return {
    greeting: "hello from ctx",
    token: "secret-token",
    users: new Map([["7", { id: "7", name: "Ada" }]]),
  };
}
