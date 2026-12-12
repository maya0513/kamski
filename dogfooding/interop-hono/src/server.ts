import { listen, type ServerHandle } from "@kamski-js/backend/node";
import { createApp } from "./app.ts";
import { createCtx } from "./notes.ts";

export function startServer(port: number, apiKey: string): Promise<ServerHandle> {
  const app = createApp(createCtx(apiKey));
  return listen((request) => Promise.resolve(app.fetch(request)), { host: "127.0.0.1", port });
}
