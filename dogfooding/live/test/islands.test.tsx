// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { BoardFeed } from "../islands/BoardFeed.tsx";
import { ChannelFeed } from "../islands/ChannelFeed.tsx";
import { CompactPanel } from "../islands/CompactPanel.tsx";
import { DisplayNameForm } from "../islands/DisplayNameForm.tsx";
import { NoticePanel } from "../islands/NoticePanel.tsx";
import { ShiftSummary } from "../islands/ShiftSummary.tsx";
import { flush, installFetch, mount, setValue, submitForm } from "./dom-helpers.ts";
import { makeApp } from "./helpers.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

class FakeEventSource {
  public static instances: FakeEventSource[] = [];

  public closed = false;
  private readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();

  public constructor(public readonly url: string) {
    FakeEventSource.instances.push(this);
  }

  public addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    const existing = this.listeners.get(type) ?? [];
    existing.push(listener);
    this.listeners.set(type, existing);
  }

  public removeEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    const existing = this.listeners.get(type) ?? [];
    this.listeners.set(
      type,
      existing.filter((candidate) => candidate !== listener),
    );
  }

  public close(): void {
    this.closed = true;
  }

  public emit(type: string, data: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(new MessageEvent(type, { data }));
    }
  }
}

describe("BoardFeed island", () => {
  it("lists updates and status from the event source and closes it on unmount", async () => {
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
    const { container, unmount } = mount(<BoardFeed />);
    await flush();
    expect(container.textContent).toContain("Listening to the board");
    expect(container.textContent).toContain("Waiting for the board status");
    const source = FakeEventSource.instances[0];
    if (source === undefined) {
      throw new Error("expected an event source");
    }
    expect(source.url).toBe("/api/board/events?since=0");
    source.emit("error", "");
    await flush();
    expect(container.textContent).toContain("connection lost; the browser will retry");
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
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(FakeEventSource.instances[1]?.url).toBe("/api/board/events?since=7");
    unmount();
    await flush();
    expect(FakeEventSource.instances[1]?.closed).toBe(true);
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
    FakeEventSource.instances = [];
    vi.stubGlobal("EventSource", FakeEventSource);
    const { container, unmount } = mount(<ChannelFeed />);
    await flush();
    expect(container.textContent).toContain("No messages on this channel yet.");
    const gate = FakeEventSource.instances[0];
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
    expect(FakeEventSource.instances[1]?.url).toBe("/api/channels/gate/events?since=5");
    [...container.querySelectorAll("button")]
      .find((button) => button.textContent === "Legacy drill")
      ?.click();
    await flush();
    expect(container.textContent).toContain("Listening to the legacy channel");
    expect(container.textContent).toContain("No messages on this channel yet.");
    expect(FakeEventSource.instances.at(-1)?.url).toBe("/api/channels/legacy/events?since=0");
    unmount();
    await flush();
    expect(FakeEventSource.instances.at(-1)?.closed).toBe(true);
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
