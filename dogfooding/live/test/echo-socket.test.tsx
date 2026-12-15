// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatchSocket, routeEntries } from "@kamski-js/backend";
import echoEndpoint from "../endpoints/echo-socket.ts";
import EchoSocket from "../islands/EchoSocket.tsx";
import { flush, mount, setValue } from "./dom-helpers.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

class FakeWebSocket {
  public static instances: FakeWebSocket[] = [];
  public closed = false;
  public sent: string[] = [];
  private readonly listeners = new Map<string, ((event: { data?: unknown }) => void)[]>();

  public constructor(public readonly url: string) {
    FakeWebSocket.instances.push(this);
  }

  public addEventListener(
    type: string,
    listener: (event: { data?: unknown }) => void,
  ): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  public send(text: string): void {
    this.sent.push(text);
  }

  public close(): void {
    this.closed = true;
  }

  public emit(data: string): void {
    for (const listener of this.listeners.get("message") ?? []) {
      listener({ data });
    }
  }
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
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
    const { container, unmount } = mount(<EchoSocket />);
    await flush();
    const socket = FakeWebSocket.instances[0];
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
