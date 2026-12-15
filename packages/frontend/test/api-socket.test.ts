import { describe, expect, it } from "vite-plus/test";
import { createApiClient } from "../src/client/api-client.ts";
import { connectSocket } from "../src/client/api-socket.ts";

function fakeSocket(): {
  factory(url: string): {
    send(text: string): void;
    close(): void;
    addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  };
  urls: string[];
  sent: string[];
  emit(type: string, data?: unknown): void;
  closed(): boolean;
} {
  const urls: string[] = [];
  const sent: string[] = [];
  const listeners = new Map<string, ((event: { data?: unknown }) => void)[]>();
  let closed = false;
  return {
    closed: () => closed,
    emit(type, data): void {
      for (const listener of listeners.get(type) ?? []) {
        listener({ data });
      }
    },
    factory(url) {
      urls.push(url);
      return {
        addEventListener(type, listener): void {
          listeners.set(type, [...(listeners.get(type) ?? []), listener]);
        },
        close(): void {
          closed = true;
        },
        send(text): void {
          sent.push(text);
        },
      };
    },
    sent,
    urls,
  };
}

describe("client socket", () => {
  it("connects, exchanges JSON, and reports errors and close", () => {
    const fake = fakeSocket();
    const received: unknown[] = [];
    const errors: unknown[] = [];
    let closes = 0;
    const socket = connectSocket<{ text: string }, { text: string }>(
      "https://example.com/api/echo",
      {
        onClose: () => {
          closes += 1;
        },
        onError: (error) => {
          errors.push(error);
        },
        onMessage: (message) => {
          received.push(message);
        },
      },
      (url: string) => fake.factory(url),
    );
    expect(fake.urls).toEqual(["wss://example.com/api/echo"]);
    socket.send({ text: "hi" });
    expect(fake.sent).toEqual([JSON.stringify({ text: "hi" })]);
    fake.emit("message", JSON.stringify({ text: "yo" }));
    fake.emit("message", "not json");
    fake.emit("error", new Error("boom"));
    fake.emit("close");
    socket.close();
    expect(received).toEqual([{ text: "yo" }]);
    expect(errors).toHaveLength(2);
    expect(closes).toBe(1);
    expect(fake.closed()).toBe(true);
  });

  it("uses the browser WebSocket and location for a relative url", () => {
    const fake = fakeSocket();
    const globals = globalThis as Record<string, unknown>;
    const previousSocket = globals.WebSocket;
    const previousLocation = globals.location;
    globals.WebSocket = function WebSocket(url: string) {
      return fake.factory(url);
    };
    globals.location = { origin: "http://127.0.0.1:8914" };
    try {
      const socket = connectSocket("/api/echo", { onMessage: () => undefined });
      socket.close();
      expect(fake.urls).toEqual(["ws://127.0.0.1:8914/api/echo"]);
    } finally {
      globals.WebSocket = previousSocket;
      globals.location = previousLocation;
    }
  });

  it("routes through the generated client shape and rejects misuse", async () => {
    const fake = fakeSocket();
    const client = createApiClient(
      [
        { key: "GET /api/echo", method: "GET", path: "/api/echo", socket: true },
        { key: "GET /api/plain", method: "GET", path: "/api/plain" },
      ],
      { baseUrl: "https://example.com", webSocket: (url: string) => fake.factory(url) },
    ) as unknown as {
      socket(
        key: string,
        handlers: { onMessage(message: unknown): void },
        input?: unknown,
      ): { send(message: unknown): void; close(): void };
      request(key: string): Promise<unknown>;
    };
    const socket = client.socket("GET /api/echo", { onMessage: () => undefined });
    socket.send({ text: "hi" });
    socket.close();
    expect(fake.urls).toEqual(["wss://example.com/api/echo"]);
    expect(() => client.socket("GET /api/plain", { onMessage: () => undefined })).toThrow(
      "is not a socket endpoint",
    );
    expect(() =>
      client.socket("GET /api/echo", { onMessage: () => undefined }, { headers: { a: "b" } }),
    ).toThrow("cannot send custom headers");
    const bare = createApiClient([
      { key: "GET /api/echo", method: "GET", path: "/api/echo", socket: true },
    ]) as unknown as typeof client;
    const globals = globalThis as Record<string, unknown>;
    const previousSocket = globals.WebSocket;
    const previousLocation = globals.location;
    globals.WebSocket = function WebSocket(url: string) {
      return fake.factory(url);
    };
    globals.location = { origin: "http://127.0.0.1:8914" };
    try {
      bare.socket("GET /api/echo", { onMessage: () => undefined }).close();
    } finally {
      globals.WebSocket = previousSocket;
      globals.location = previousLocation;
    }
    return expect(client.request("GET /api/echo")).rejects.toThrow("use socket()");
  });
});
