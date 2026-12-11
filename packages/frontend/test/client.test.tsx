// @vitest-environment happy-dom
import { signal, useSignal, type Signal } from "@preact/signals";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  mountIslands,
  readPayload,
  scheduleHydration,
  SerializeError,
  SignalDeserializeError,
} from "../src/client/client.ts";
import { serialize } from "../src/serializer.ts";

function Counter(props: { initial: number }) {
  const count = useSignal(props.initial);
  return (
    <button type="button" onClick={() => (count.value += 1)}>
      count {count.value}
    </button>
  );
}

function setupPage(trigger: string, props: unknown, options?: { ssr?: string; src?: string }) {
  const ssr = options?.ssr ?? '<button type="button">count 3</button>';
  const src = options?.src ?? "/assets/islands/Counter.js";
  document.body.innerHTML = [
    `<kamski-island data-kamski-island="Counter" data-kamski-id="0" data-kamski-trigger="${trigger}">${ssr}</kamski-island>`,
    `<script type="application/json" data-kamski-payload>${JSON.stringify([
      { id: 0, name: "Counter", src, props: serialize(props), trigger },
    ])}</script>`,
  ].join("");
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.restoreAllMocks();
});

describe("readPayload", () => {
  it("returns [] without a payload script", () => {
    expect(readPayload(document)).toEqual([]);
  });
  it("parses payload entries", () => {
    setupPage("load", { initial: 3 });
    expect(readPayload(document)).toHaveLength(1);
  });
  it("rejects non-object payload entries", () => {
    document.body.innerHTML = `<script type="application/json" data-kamski-payload>[42]</script>`;
    expect(() => readPayload(document)).toThrow("invalid kamski payload entry at index 0");
  });
  it("rejects a payload that is not valid JSON, keeping the parse error as cause", () => {
    document.body.innerHTML = "<script data-kamski-payload>[{</script>";
    let caught: unknown;
    try {
      readPayload(document);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(TypeError);
    expect((caught as Error).message).toBe("kamski payload is not valid JSON");
    expect((caught as Error).cause).toBeInstanceOf(SyntaxError);
  });
  it("names the index of a later invalid payload entry", () => {
    const valid = { id: 0, name: "Counter", props: "{}", src: "/x.js", trigger: "load" };
    document.body.innerHTML = `<script type="application/json" data-kamski-payload>${JSON.stringify([valid, 42])}</script>`;
    expect(() => readPayload(document)).toThrow("invalid kamski payload entry at index 1");
  });

  it("rejects a non-array payload", () => {
    document.body.innerHTML = '<script data-kamski-payload>{"x":1}</script>';
    expect(() => readPayload(document)).toThrow("must be an array");
  });
  it("rejects entries whose fields have the wrong type", () => {
    const valid = { id: 0, name: "Counter", props: "{}", src: "/x.js", trigger: "load" };
    const broken: Record<string, unknown>[] = [
      { ...valid, id: "0" },
      { ...valid, name: 7 },
      { ...valid, src: null },
      { ...valid, trigger: false },
      { ...valid, props: 3 },
      { id: 0, name: "Counter", src: "/x.js", trigger: "load" },
      null as unknown as Record<string, unknown>,
    ];
    for (const entry of broken) {
      document.body.innerHTML = `<script type="application/json" data-kamski-payload>${JSON.stringify([entry])}</script>`;
      expect(() => readPayload(document)).toThrow("invalid kamski payload entry");
    }
  });
  it("parses a payload surrounded by whitespace", () => {
    const valid = { id: 0, name: "Counter", props: "{}", src: "/x.js", trigger: "load" };
    document.body.innerHTML = `<script type="application/json" data-kamski-payload>\n  ${JSON.stringify([valid])}  \n</script>`;
    expect(readPayload(document)).toHaveLength(1);
  });
  it("treats a whitespace-only payload script as an empty array", () => {
    document.body.innerHTML = "<script data-kamski-payload>   </script>";
    expect(readPayload(document)).toEqual([]);
  });
  it("treats an empty payload script as an empty array", () => {
    document.body.innerHTML = "<script data-kamski-payload></script>";
    expect(readPayload(document)).toEqual([]);
  });
});

async function importCounter(src: string): Promise<unknown> {
  expect(src).toBe("/assets/islands/Counter.js");
  await Promise.resolve();
  return { default: Counter };
}

async function emptyModule(): Promise<unknown> {
  await Promise.resolve();
  return {};
}

async function numberModule(): Promise<unknown> {
  await Promise.resolve();
  return { default: 42 };
}

async function nullModule(): Promise<unknown> {
  await Promise.resolve();
  return null;
}

async function importSignalCounter(): Promise<unknown> {
  await Promise.resolve();
  return {
    default: (props: { count: Signal<number> }) => <p>count {props.count.value}</p>,
  };
}

describe("mountIslands", () => {
  it("hydrates a load island from its own module and makes it interactive", async () => {
    setupPage("load", { initial: 3 });
    await expect(mountIslands({ importModule: importCounter })).resolves.toBe(1);
    const button = document.querySelector("button");
    if (button === null) {
      throw new Error("button missing");
    }
    expect(button.textContent).toContain("count 3");
    button.click();
    await Promise.resolve();
    expect(document.querySelector("button")?.textContent).toContain("count 4");
  });
  it("keeps SSR children untouched while hydrating", async () => {
    setupPage(
      "load",
      { initial: 3 },
      {
        ssr: '<button type="button" data-ssr="1">count 3</button><kamski-children><p class="kid">static</p></kamski-children>',
      },
    );
    const el = document.querySelector("kamski-island");
    const marker = el?.querySelector("kamski-children");
    const kid = marker?.querySelector(".kid");
    await expect(mountIslands({ importModule: importCounter })).resolves.toBe(1);
    expect(el?.querySelector("kamski-children")).toBe(marker);
    expect(marker?.querySelector(".kid")).toBe(kid);
    expect(el?.lastElementChild).toBe(marker);
    const button = el?.querySelector("button");
    expect(button?.textContent).toContain("count 3");
    expect(button?.dataset.ssr).toBe("1");
  });
  it("keeps SSR children when rendering an only island", async () => {
    setupPage(
      "only",
      { initial: 8 },
      {
        ssr: '<kamski-children><p class="kid">static</p></kamski-children>',
      },
    );
    const el = document.querySelector("kamski-island");
    const marker = el?.querySelector("kamski-children");
    await expect(mountIslands({ importModule: importCounter })).resolves.toBe(1);
    expect(el?.querySelector("button")?.textContent).toContain("count 8");
    expect(el?.querySelector("kamski-children")).toBe(marker);
    expect(el?.lastElementChild).toBe(marker);
  });
  it("renders an only island from scratch", async () => {
    setupPage("only", { initial: 8 }, { ssr: "" });
    await expect(mountIslands({ importModule: importCounter })).resolves.toBe(1);
    expect(document.querySelector("button")?.textContent).toContain("count 8");
  });
  it("hydrates signal props by loading the signals runtime on demand", async () => {
    setupPage("load", { count: signal(5) }, { ssr: "<p>count 5</p>" });
    await expect(mountIslands({ importModule: importSignalCounter })).resolves.toBe(1);
    expect(document.querySelector("p")?.textContent).toContain("count 5");
  });
  it("throws when island props do not decode to an object", async () => {
    setupPage("load", "nope");
    await expect(mountIslands({ importModule: importCounter })).rejects.toThrow(
      "island props must be an object",
    );
  });
  it("throws for missing elements", async () => {
    setupPage("load", { initial: 1 });
    document.body.innerHTML = document.body.innerHTML
      .replace("<kamski-island", "<x-island")
      .replace("</kamski-island>", "</x-island>");
    await expect(mountIslands({ importModule: importCounter })).rejects.toThrow(
      "island element not found",
    );
  });
  it("rejects island modules without a component default export", async () => {
    setupPage("load", { initial: 1 });
    await expect(mountIslands({ importModule: emptyModule })).rejects.toThrow("no default export");
    await expect(mountIslands({ importModule: numberModule })).rejects.toThrow("not a component");
    await expect(mountIslands({ importModule: nullModule })).rejects.toThrow("no default export");
  });
  it("throws when island props decode to null or an array", async () => {
    setupPage("load", null);
    await expect(mountIslands({ importModule: importCounter })).rejects.toThrow(
      "island props must be an object",
    );
    setupPage("load", [1, 2]);
    await expect(mountIslands({ importModule: importCounter })).rejects.toThrow(
      "island props must be an object",
    );
  });
  it("does not reject object-shaped component defaults as non-components", async () => {
    setupPage("load", { initial: 1 });
    let message = "";
    try {
      await mountIslands({
        importModule: async () => {
          await Promise.resolve();
          return { default: {} };
        },
      });
    } catch (error) {
      ({ message } = error as Error);
    }
    expect(message).not.toContain("not a component");
  });
  it("hydrates load islands in place and renders only islands from scratch", async () => {
    const stale = '<button type="button" data-ssr="1">stale</button>';
    setupPage("load", { initial: 8 }, { ssr: stale });
    await mountIslands({ importModule: importCounter });
    const hydrated = document.querySelector("button");
    expect(hydrated?.textContent).toContain("count 8");
    expect(hydrated?.dataset.ssr).toBe("1");
    setupPage("only", { initial: 8 }, { ssr: stale });
    await mountIslands({ importModule: importCounter });
    const rendered = document.querySelector("button");
    expect(rendered?.textContent).toContain("count 8");
    expect(rendered?.dataset.ssr).toBeUndefined();
  });
  it("returns 0 when the page has no payload", async () => {
    await expect(mountIslands({ importModule: importCounter })).resolves.toBe(0);
  });
  it("does not wait for deferred triggers, which mount when they fire", async () => {
    let idleCallback: (() => void) | undefined;
    vi.stubGlobal("requestIdleCallback", (cb: () => void) => {
      idleCallback = cb;
      return 1;
    });
    setupPage("idle", { initial: 5 });
    await expect(mountIslands({ importModule: importCounter })).resolves.toBe(1);
    expect(document.querySelector("button")?.textContent).toContain("count 3");
    if (idleCallback === undefined) {
      throw new Error("idle callback not registered");
    }
    idleCallback();
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(document.querySelector("button")?.textContent).toContain("count 5");
    vi.unstubAllGlobals();
  });
  it("loads modules with the default importer", async () => {
    const src = "data:text/javascript,export%20default%20()%20%3D%3E%20%22mounted%22";
    setupPage("only", {}, { ssr: "", src });
    await expect(mountIslands()).resolves.toBe(1);
    expect(document.querySelector("kamski-island")?.textContent).toBe("mounted");
  });
});

describe("scheduleHydration", () => {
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
    let callback: IntersectionObserverCallback | undefined;
    const observed: Element[] = [];
    let disconnects = 0;
    class FakeObserver {
      constructor(cb: IntersectionObserverCallback) {
        callback = cb;
      }
      observe(el: Element): void {
        observed.push(el);
      }
      disconnect(): void {
        disconnects += 1;
      }
      unobserve(): void {}
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
      root = null;
      rootMargin = "";
      thresholds = [];
    }
    vi.stubGlobal("IntersectionObserver", FakeObserver);
    const task = vi.fn();
    scheduleHydration("visible", document.body, task);
    if (callback === undefined) {
      throw new Error("observer not created");
    }
    expect(observed).toEqual([document.body]);
    const entry = { isIntersecting: false } as IntersectionObserverEntry;
    callback([entry], {} as IntersectionObserver);
    expect(task).not.toHaveBeenCalled();
    expect(disconnects).toBe(0);
    callback([{ isIntersecting: true } as IntersectionObserverEntry], {} as IntersectionObserver);
    expect(task).toHaveBeenCalled();
    expect(disconnects).toBe(1);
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
});
