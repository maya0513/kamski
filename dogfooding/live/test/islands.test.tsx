// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { BoardFeed } from "../islands/BoardFeed.tsx";
import { CompactPanel } from "../islands/CompactPanel.tsx";
import { DisplayNameForm } from "../islands/DisplayNameForm.tsx";
import { NoticePanel } from "../islands/NoticePanel.tsx";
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
    expect(source.url).toBe("/api/board/events");
    source.emit("status", JSON.stringify({ openTasks: 14, when: "2026-12-11T00:00:00Z" }));
    for (let i = 1; i <= 6; i += 1) {
      source.emit(
        "update",
        JSON.stringify({
          message: `update ${i}`,
          when: `2026-12-11T00:00:0${i}Z`,
          zone: "North gate",
        }),
      );
    }
    await flush();
    expect(container.textContent).toContain("14 open tasks across the site.");
    expect(container.textContent).toContain("update 6");
    expect(container.textContent).not.toContain("update 1");
    expect(container.querySelectorAll("li")).toHaveLength(5);
    unmount();
    await flush();
    expect(source.closed).toBe(true);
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
    expect(container.textContent).toContain("Could not save that display name.");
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
  });
});
