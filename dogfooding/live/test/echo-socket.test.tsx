// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatchSocket, routeEntries } from "@kamski-js/backend";
import echoEndpoint from "../endpoints/echo-socket.ts";
import EchoSocket from "../islands/EchoSocket.tsx";
import { flush, mount, setValue } from "./dom-helpers.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

interface FakeWebSocket {
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  close(): void;
  closed: boolean;
  emit(data: string): void;
  send(text: string): void;
  sent: string[];
  url: string;
}

const fakeWebSockets: FakeWebSocket[] = [];

function FakeWebSocket(url: string): FakeWebSocket {
  const listeners = new Map<string, ((event: { data?: unknown }) => void)[]>();
  const socket: FakeWebSocket = {
    closed: false,
    sent: [],
    url,
    addEventListener(type, listener): void {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    send(text): void {
      socket.sent.push(text);
    },
    close(): void {
      socket.closed = true;
    },
    emit(data): void {
      for (const listener of listeners.get("message") ?? []) {
        listener({ data });
      }
    },
  };
  fakeWebSockets.push(socket);
  return socket;
}

describe("echo socket", () => {
  it("echoes typed messages over a transport", async () => {
    const sent: string[] = [];
    let listener: ((text: string) => void) | undefined;
    const result = await dispatchSocket(
      routeEntries([echoEndpoint]),
      new Request("http://localhost/api/echo"),
      {
        ctx: {},
        transport: {
          close: () => undefined,
          onClose: () => undefined,
          onMessage: (next) => {
            listener = next;
          },
          send: (text) => {
            sent.push(text);
          },
        },
      },
    );
    expect(result).toEqual({
      accepted: true,
      headers: { "x-live-echo": "dogfooding" },
      setCookies: ["live_echo=connected; Path=/; SameSite=Lax"],
    });
    listener?.(JSON.stringify({ text: "hello" }));
    expect(sent).toEqual([
      JSON.stringify({ text: "connected" }),
      JSON.stringify({ text: "echo: hello" }),
    ]);
  });

  it("renders messages and sends the draft from the island", async () => {
    fakeWebSockets.length = 0;
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const { container, unmount } = mount(<EchoSocket />);
    await flush();
    const socket = fakeWebSockets[0];
    if (socket === undefined) {
      throw new Error("socket missing");
    }
    socket.emit(JSON.stringify({ text: "connected" }));
    await flush();
    expect(container.textContent).toContain("connected");
    const input = container.querySelector("input");
    if (input === null) {
      throw new Error("input missing");
    }
    setValue(input, "hello");
    container.querySelector("button")?.click();
    expect(socket.sent).toEqual([JSON.stringify({ text: "hello" })]);
    unmount();
    await flush();
    expect(socket.closed).toBe(true);
  });
});
