// @vitest-environment happy-dom
import { signal, type Signal } from "@preact/signals";
import { h, render } from "preact";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import { mountIslands, readPayload } from "../src/client/islands.ts";
import { defineIsland } from "../src/client/frontend.ts";
import { Fragment, jsx, jsxDEV, jsxs } from "../src/client/jsx-runtime.ts";
import { Counter, importCounter, setupPage } from "./client-helpers.tsx";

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
    expect(() => readPayload(document)).toThrow("kamski payload entry at index 0 must carry");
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
    expect(() => readPayload(document)).toThrow("kamski payload entry at index 1 must carry");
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
      expect(() => readPayload(document)).toThrow("kamski payload entry at index 0 must carry");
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
  it("rejects payload entries whose src is not a same-origin path", async () => {
    const src = "data:text/javascript,export%20default%20()%20%3D%3E%20%22mounted%22";
    setupPage("only", {}, { ssr: "", src });
    await expect(mountIslands()).rejects.toThrow(TypeError);
  });
});

describe("mountIslands duplicate ids", () => {
  it("mounts the first element when island ids are duplicated", async () => {
    setupPage("load", { initial: 3 });
    const duplicate = document.createElement("kamski-island");
    duplicate.dataset.kamskiId = "0";
    document.body.append(duplicate);
    await expect(mountIslands({ importModule: importCounter })).resolves.toBe(1);
    expect(document.querySelector("kamski-island button")?.textContent).toContain("count 3");
    expect(duplicate.innerHTML).toBe("");
  });
});

describe("client defineIsland", () => {
  it("keeps the definition and renders the component directly", () => {
    const Island = defineIsland(Counter, { trigger: "load" });
    expect(Island.definition.component).toBe(Counter);
    expect(Island.definition.trigger).toBe("load");
    const Idle = defineIsland(Counter, { trigger: "idle" });
    expect(Idle.definition.trigger).toBe("idle");
    document.body.innerHTML = '<div id="host"></div>';
    const host = document.querySelector("#host");
    if (host === null) {
      throw new Error("host missing");
    }
    render(h(Island, { initial: 2 }), host);
    expect(host.textContent).toContain("count 2");
    const host2 = document.createElement("div");
    render(h(Island, { hydrate: "visible", initial: 3 }), host2);
    expect(host2.textContent).toContain("count 3");
    const staticIsland = defineIsland(Counter, { trigger: "none" });
    expect(() => staticIsland({ hydrate: "load", initial: 4 })).toThrow("cannot enable hydration");
  });
});

describe("client jsx runtime", () => {
  it("creates vnodes through h with key and children handling", () => {
    const plain = jsx("p", { children: "hi" });
    expect(plain.type).toBe("p");
    expect(plain.props).toEqual({ children: "hi" });
    const keyed = jsxs("li", { children: "x" }, "k1");
    expect(keyed.key).toBe("k1");
    const nullProps = jsxDEV("br", null);
    expect(nullProps.type).toBe("br");
    const keyedNull = jsx("br", null, 7);
    expect(keyedNull.key).toBe(7);
    const frag = jsx(Fragment, { children: "f" });
    expect(frag.type).toBe(Fragment);
    const ref = { current: null };
    const withRef = jsx("div", { ref });
    expect(withRef.ref).toBe(ref);
    expect(withRef.props).toEqual({});
  });
});
