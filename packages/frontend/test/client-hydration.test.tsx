// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  mountIslands,
  scheduleHydration,
  SerializeError,
  SignalDeserializeError,
} from "../src/client/client.ts";
import { importCounter, setupPage } from "./client-helpers.tsx";

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

function fakeIntersectionObserver(): {
  FakeObserver: typeof IntersectionObserver;
  observed: Element[];
  disconnects(): number;
  callback(): IntersectionObserverCallback;
} {
  let callback: IntersectionObserverCallback | undefined;
  const observed: Element[] = [];
  let disconnectCount = 0;
  class FakeObserver {
    constructor(cb: IntersectionObserverCallback) {
      callback = cb;
    }
    observe(el: Element): void {
      observed.push(el);
    }
    disconnect(): void {
      disconnectCount += 1;
    }
    unobserve(): void {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
    root = null;
    rootMargin = "";
    thresholds = [];
  }
  return {
    FakeObserver: FakeObserver as unknown as typeof IntersectionObserver,
    observed,
    disconnects: () => disconnectCount,
    callback: () => {
      if (callback === undefined) {
        throw new Error("observer not created");
      }
      return callback;
    },
  };
}

describe("scheduleHydration", () => {
  it("runs load and only tasks immediately", () => {
    const task = vi.fn();
    scheduleHydration("load", document.body, task);
    scheduleHydration("only", document.body, task);
    expect(task).toHaveBeenCalledTimes(2);
  });

  it("runs idle tasks via requestIdleCallback when available", () => {
    const ric = vi.fn((cb: () => void) => {
      cb();
      return 1;
    });
    vi.stubGlobal("requestIdleCallback", ric);
    const task = vi.fn();
    scheduleHydration("idle", document.body, task);
    expect(ric).toHaveBeenCalled();
    expect(task).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
  it("falls back to a timer for idle when requestIdleCallback is missing", () => {
    vi.useFakeTimers();
    const task = vi.fn();
    scheduleHydration("idle", document.body, task);
    vi.advanceTimersByTime(200);
    expect(task).toHaveBeenCalled();
    vi.useRealTimers();
  });
  it("runs visible tasks when the element intersects", () => {
    const fake = fakeIntersectionObserver();
    vi.stubGlobal("IntersectionObserver", fake.FakeObserver);
    const task = vi.fn();
    scheduleHydration("visible", document.body, task);
    expect(fake.observed).toEqual([document.body]);
    const entry = { isIntersecting: false } as IntersectionObserverEntry;
    fake.callback()([entry], {} as IntersectionObserver);
    expect(task).not.toHaveBeenCalled();
    expect(fake.disconnects()).toBe(0);
    fake.callback()(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    expect(task).toHaveBeenCalled();
    expect(fake.disconnects()).toBe(1);
    vi.unstubAllGlobals();
  });
  it("runs media tasks immediately when matching, or on change", () => {
    const listeners = new Map<string, (e: MediaQueryListEvent) => void>(),
      mql = {
        addEventListener: (name: string, fn: (e: MediaQueryListEvent) => void) =>
          listeners.set(name, fn),
        matches: false,
        removeEventListener: (name: string) => listeners.delete(name),
      };
    vi.stubGlobal("matchMedia", () => mql);
    const task = vi.fn();
    scheduleHydration({ media: "(min-width: 1px)" }, document.body, task);
    expect(task).not.toHaveBeenCalled();
    listeners.get("change")?.({ matches: false } as MediaQueryListEvent);
    expect(task).not.toHaveBeenCalled();
    listeners.get("change")?.({ matches: true } as MediaQueryListEvent);
    expect(task).toHaveBeenCalledTimes(1);
    expect(listeners.has("change")).toBe(false);
    const task2 = vi.fn();
    mql.matches = true;
    scheduleHydration({ media: "(min-width: 1px)" }, document.body, task2);
    expect(task2).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("mountIslands diagnostics", () => {
  it("names the island when its hydrate trigger cannot be parsed", async () => {
    setupPage("whenever", { initial: 3 });
    const error: unknown = await mountIslands({ importModule: importCounter }).then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toBe(
      "island Counter#0 has an invalid hydrate trigger: whenever",
    );
    expect((error as Error).cause).toBeInstanceOf(Error);
    expect(((error as Error).cause as Error).message).toBe("unknown hydrate trigger: whenever");
  });

  it("names the island when its props cannot be deserialized", async () => {
    document.body.innerHTML = [
      '<kamski-island data-kamski-island="Counter" data-kamski-id="0"></kamski-island>',
      `<script type="application/json" data-kamski-payload>${JSON.stringify([
        { id: 0, name: "Counter", props: "not serialized", src: "/x.js", trigger: "load" },
      ])}</script>`,
    ].join("");
    const error: unknown = await mountIslands({ importModule: importCounter }).then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(SerializeError);
    expect((error as Error).name).toBe("SerializeError");
    expect((error as Error).message).toBe("island props could not be deserialized: Counter#0");
    expect((error as Error).cause).toBeInstanceOf(SyntaxError);
    expect(new SignalDeserializeError()).toBeInstanceOf(SerializeError);
    expect(new SignalDeserializeError().name).toBe("SignalDeserializeError");
  });
  it("hydrates island props written in the legacy object-tagged format", async () => {
    document.body.innerHTML = [
      '<kamski-island data-kamski-island="Counter" data-kamski-id="0"><button type="button">count 3</button></kamski-island>',
      `<script type="application/json" data-kamski-payload>${JSON.stringify([
        {
          id: 0,
          name: "Counter",
          props: JSON.stringify({
            $: "obj",
            entries: [["initial", { $: "num", v: 3 }]],
            id: 0,
          }),
          src: "/assets/islands/Counter.js",
          trigger: "load",
        },
      ])}</script>`,
    ].join("");
    await expect(mountIslands({ importModule: importCounter })).resolves.toBe(1);
    expect(document.body.textContent).toContain("count 3");
  });

  it("names the island when legacy island props are invalid", async () => {
    document.body.innerHTML = [
      '<kamski-island data-kamski-island="Counter" data-kamski-id="0"></kamski-island>',
      `<script type="application/json" data-kamski-payload>${JSON.stringify([
        {
          id: 0,
          name: "Counter",
          props: JSON.stringify({ $: "bogus" }),
          src: "/assets/islands/Counter.js",
          trigger: "load",
        },
      ])}</script>`,
    ].join("");
    const error: unknown = await mountIslands({ importModule: importCounter }).then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(SerializeError);
    expect((error as Error).message).toBe("island props could not be deserialized: Counter#0");
    expect(((error as Error).cause as Error).message).toBe("invalid encoded value");
  });

  it("names the island when decoded props are invalid", async () => {
    document.body.innerHTML = [
      '<kamski-island data-kamski-island="Counter" data-kamski-id="0"></kamski-island>',
      `<script type="application/json" data-kamski-payload>${JSON.stringify([
        { id: 0, name: "Counter", props: '["bogus"]', src: "/x.js", trigger: "load" },
      ])}</script>`,
    ].join("");
    const error: unknown = await mountIslands({ importModule: importCounter }).then(
      () => null,
      (error_: unknown) => error_,
    );
    expect(error).toBeInstanceOf(SerializeError);
    expect((error as Error).message).toBe("island props could not be deserialized: Counter#0");
    expect(((error as Error).cause as Error).message).toBe("invalid encoded value");
  });
});

describe("mountIslands deferred triggers", () => {
  it("schedules visible islands through the deferred scheduler", async () => {
    const fake = fakeIntersectionObserver();
    vi.stubGlobal("IntersectionObserver", fake.FakeObserver);
    setupPage("visible", { initial: 3 });
    await expect(mountIslands({ importModule: importCounter })).resolves.toBe(1);
    fake.callback()(
      [{ isIntersecting: true } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
    await vi.waitFor(() => {
      expect(document.body.textContent).toContain("count 3");
    });
    vi.unstubAllGlobals();
  });

  it("schedules media islands through the deferred scheduler", async () => {
    vi.stubGlobal("matchMedia", () => ({
      addEventListener: () => {},
      matches: true,
      removeEventListener: () => {},
    }));
    setupPage("media:(min-width: 1px)", { initial: 3 });
    await expect(mountIslands({ importModule: importCounter })).resolves.toBe(1);
    await vi.waitFor(() => {
      expect(document.body.textContent).toContain("count 3");
    });
    vi.unstubAllGlobals();
  });
});
