// @vitest-environment happy-dom
import { ClientEnvContext } from "@kamski-js/frontend/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BoardFeed } from "../islands/BoardFeed.tsx";
import { ChannelFeed } from "../islands/ChannelFeed.tsx";
import { CompactPanel } from "../islands/CompactPanel.tsx";
import { DisplayNameForm } from "../islands/DisplayNameForm.tsx";
import { NoticePanel } from "../islands/NoticePanel.tsx";
import { ShiftSummary } from "../islands/ShiftSummary.tsx";
import { flush, installFetch, mount, setValue, submitForm } from "./dom-helpers.ts";
import { makeApp } from "./test-helpers.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

interface FakeEventSource {
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
  closed: boolean;
  emit(type: string, data: string): void;
  removeEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  url: string;
}

const fakeEventSources: FakeEventSource[] = [];

function FakeEventSource(url: string): FakeEventSource {
  const listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();
  const source: FakeEventSource = {
    closed: false,
    url,
    addEventListener(type, listener): void {
      const existing = listeners.get(type) ?? [];
      existing.push(listener);
      listeners.set(type, existing);
    },
    removeEventListener(): void {
      // Queued events from a closed source can still reach its handlers.
    },
    close(): void {
      source.closed = true;
    },
    emit(type, data): void {
      for (const listener of listeners.get(type) ?? []) {
        listener(new MessageEvent(type, { data }));
      }
    },
  };
  fakeEventSources.push(source);
  return source;
}

describe("BoardFeed island", () => {
  it("lists updates and status from the event source and closes it on unmount", async () => {
    fakeEventSources.length = 0;
    vi.stubGlobal("EventSource", FakeEventSource);
    const { container, unmount } = mount(
      <ClientEnvContext.Provider value={{ BOARD_MAX_EVENTS: 5, BOARD_SHOW_RECONNECT: true }}>
        <BoardFeed />
      </ClientEnvContext.Provider>,
    );
    await flush();
    expect(container.textContent).toContain("Listening to the board");
    expect(container.textContent).toContain("Waiting for the board status");
    const source = fakeEventSources[0];
    if (source === undefined) {
      throw new Error("expected an event source");
    }
    expect(source.url).toBe("/api/board/events?since=0");
    source.emit("error", "");
    await flush();
    expect(container.textContent).toContain("connection lost; the browser will retry");
    source.emit("status", "{broken");
    await flush();
    expect(container.textContent).toContain(
      "dropped a malformed status event; the stream is still open",
    );
    source.emit("status", JSON.stringify({ openTasks: 14, seq: 1, when: "2026-12-11T00:00:00Z" }));
    source.emit("status", JSON.stringify({ openTasks: 99, seq: 1, when: "2026-12-11T00:00:00Z" }));
    for (let i = 2; i <= 7; i += 1) {
      source.emit(
        "update",
        JSON.stringify({
          message: `update ${i}`,
          seq: i,
          when: `2026-12-11T00:00:0${i}Z`,
          zone: "North gate",
        }),
      );
    }
    source.emit(
      "update",
      JSON.stringify({
        message: "duplicate",
        seq: 7,
        when: "2026-12-11T00:00:07Z",
        zone: "North gate",
      }),
    );
    await flush();
    expect(container.textContent).toContain("14 open tasks across the site.");
    expect(container.textContent).toContain("update 7");
    expect(container.textContent).not.toContain("update 2");
    expect(container.textContent).not.toContain("duplicate");
    expect(container.textContent).toContain("Connection: live.");
    expect(container.querySelectorAll("li")).toHaveLength(5);
    const reconnect = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "Reconnect from the last event",
    );
    reconnect?.click();
    await flush();
    expect(source.closed).toBe(true);
    expect(fakeEventSources).toHaveLength(2);
    expect(fakeEventSources[1]?.url).toBe("/api/board/events?since=7");
    source.emit("status", JSON.stringify({ openTasks: 99, seq: 99, when: "2026-12-11T00:00:09Z" }));
    source.emit(
      "update",
      JSON.stringify({
        message: "stale update",
        seq: 100,
        when: "2026-12-11T00:00:09Z",
        zone: "North gate",
      }),
    );
    source.emit("error", "");
    await flush();
    expect(container.textContent).toContain("14 open tasks across the site.");
    expect(container.textContent).not.toContain("stale update");
    expect(container.textContent).toContain("Connection: reconnecting.");
    unmount();
    await flush();
    expect(fakeEventSources[1]?.closed).toBe(true);
  });
});

describe("DisplayNameForm island", () => {
  it("saves the display name through the generated client", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<DisplayNameForm initialName="" />);
    await flush();
    const input = container.querySelector("input");
    if (input === null) {
      throw new Error("expected an input");
    }
    setValue(input, "Rin");
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Saved. The board will greet you as Rin.");
    expect(app.client.cookieValue("live_board_session")).toBeDefined();
  });

  it("reports a failure when the display name is empty", async () => {
    const app = makeApp();
    installFetch(app);
    const { container } = mount(<DisplayNameForm initialName="Rin" />);
    await flush();
    const input = container.querySelector("input");
    if (input === null) {
      throw new Error("expected an input");
    }
    expect(input.value).toBe("Rin");
    setValue(input, "");
    await flush();
    submitForm(container);
    await flush();
    const error = container.querySelector('[data-kamski-error-for="displayName"]');
    expect(error?.textContent).not.toBe("");
  });
});

describe("DisplayNameForm failure", () => {
  it("reports a server failure that is not a validation error", async () => {
    vi.stubGlobal("fetch", async (): Promise<Response> => new Response("oops", { status: 500 }));
    const { container } = mount(<DisplayNameForm initialName="Rin" />);
    await flush();
    submitForm(container);
    await flush();
    expect(container.textContent).toContain("Could not save that display name.");
  });
});

describe("ChannelFeed island", () => {
  it("switches channels, dedupes, reports drops, and reconnects with since", async () => {
    fakeEventSources.length = 0;
    vi.stubGlobal("EventSource", FakeEventSource);
    const { container, unmount } = mount(<ChannelFeed />);
    await flush();
    expect(container.textContent).toContain("No messages on this channel yet.");
    const gate = fakeEventSources[0];
    if (gate === undefined) {
      throw new Error("expected a gate event source");
    }
    expect(gate.url).toBe("/api/channels/gate/events?since=0");
    gate.emit(
      "message",
      JSON.stringify({ channel: "gate", level: "info", seq: 1, text: "Gate open" }),
    );
    gate.emit(
      "message",
      JSON.stringify({ channel: "gate", level: "info", seq: 1, text: "Duplicate" }),
    );
    gate.emit("heartbeat", JSON.stringify({ channel: "gate", seq: 5, text: "still listening" }));
    gate.emit("heartbeat", JSON.stringify({ channel: "gate", seq: 5, text: "still listening" }));
    await flush();
    expect(container.textContent).toContain("#1 [info] Gate open");
    expect(container.textContent).not.toContain("Duplicate");
    gate.emit("error", "");
    await flush();
    expect(container.textContent).toContain("browser will retry from the last event");
    gate.emit("message", "{broken");
    await flush();
    expect(container.textContent).toContain(
      "dropped a malformed message event; the stream is still open",
    );
    gate.emit(
      "error",
      JSON.stringify({ code: "stream_error", message: "the gate channel dropped" }),
    );
    await flush();
    expect(container.textContent).toContain(
      "stream error: the gate channel dropped; the browser will retry",
    );
    const buttons = [...container.querySelectorAll("button")];
    buttons.find((button) => button.textContent === "Reconnect this channel")?.click();
    await flush();
    expect(gate.closed).toBe(true);
    expect(fakeEventSources[1]?.url).toBe("/api/channels/gate/events?since=5");
    [...container.querySelectorAll("button")]
      .find((button) => button.textContent === "Legacy drill")
      ?.click();
    fakeEventSources[1]?.emit(
      "message",
      JSON.stringify({ channel: "gate", level: "alert", seq: 99, text: "Stale gate message" }),
    );
    await flush();
    expect(container.textContent).toContain("Listening to the legacy channel");
    expect(container.textContent).toContain("No messages on this channel yet.");
    expect(container.textContent).not.toContain("Stale gate message");
    expect(fakeEventSources.at(-1)?.url).toBe("/api/channels/legacy/events?since=0");
    gate.emit("heartbeat", JSON.stringify({ channel: "gate", seq: 100, text: "stale" }));
    gate.emit(
      "message",
      JSON.stringify({ channel: "gate", level: "alert", seq: 101, text: "Older stale message" }),
    );
    gate.emit("error", "");
    gate.emit(
      "error",
      JSON.stringify({ code: "stream_error", message: "stale drop" }),
    );
    await flush();
    expect(container.textContent).toContain("Listening to the legacy channel: connecting.");
    expect(container.textContent).not.toContain("Older stale message");
    unmount();
    await flush();
    expect(fakeEventSources.at(-1)?.closed).toBe(true);
  });
});

describe("simple board islands", () => {
  it("renders the notice panel and the compact panel", async () => {
    const notice = mount(<NoticePanel note="Lock the north gate at 18:00." />);
    await flush();
    expect(notice.container.textContent).toContain("Lock the north gate at 18:00.");
    const compact = mount(<CompactPanel />);
    await flush();
    expect(compact.container.textContent).toContain("Pocket radio");
    const shift = mount(
      <ShiftSummary
        boardSerial={9007199254740993n}
        openedAt={new Date("2026-12-13T06:00:00.000Z")}
        tags={new Set(["gate", "safety"])}
        zoneTasks={new Map([["North gate", 3]])}
      />,
    );
    await flush();
    expect(shift.container.textContent).toContain("9007199254740993");
    expect(shift.container.textContent).toContain("gate, safety");
  });
});
