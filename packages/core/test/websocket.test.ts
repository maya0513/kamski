import { describe, expect, it } from "vite-plus/test";
import { listen } from "../src/node.ts";

describe("websocket upgrade", () => {
  it("exchanges text messages with a real client", async () => {
    const server = await listen(async () => new Response("ok"), {
      onUpgrade: async (_request, transport) => {
        transport.onMessage((text) => {
          transport.send(`echo:${text}`);
        });
        return true;
      },
      port: 0,
    });
    try {
      const client = new WebSocket(`ws://127.0.0.1:${server.port}/socket`);
      const received = new Promise<string>((resolvePromise) => {
        client.addEventListener("message", (event) => {
          resolvePromise(String(event.data));
        });
      });
      await new Promise<void>((resolvePromise) => {
        client.addEventListener("open", () => {
          resolvePromise();
        });
      });
      client.send("hello");
      await expect(received).resolves.toBe("echo:hello");
      client.close();
    } finally {
      await server.close();
    }
  });
});
