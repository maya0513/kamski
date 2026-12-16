import { describe, expect, it } from "vite-plus/test";
import { defineIsland } from "../src/render/island.ts";
import { renderPage } from "../src/render/render.ts";

function Counter(props: { initial: number }) {
  return <button type="button">count {props.initial}</button>;
}

describe("declared idle timeout", () => {
  it("accepts a declared idle timeout and rejects malformed ones", () => {
    expect(
      defineIsland(Counter, { trigger: { idle: { timeoutMs: 350 } } }).definition.trigger,
    ).toEqual({ idle: { timeoutMs: 350 } });
    expect(() =>
      defineIsland(Counter, { trigger: { idle: { timeoutMs: 350 }, extra: true } } as never),
    ).toThrow('unknown trigger key "extra"');
    expect(() => defineIsland(Counter, { trigger: { idle: 350 } } as never)).toThrow(
      "an idle trigger must declare",
    );
    expect(() =>
      defineIsland(Counter, { trigger: { idle: { timeoutMs: 350, extra: true } } } as never),
    ).toThrow('unknown idle trigger key "extra"');
    expect(() =>
      defineIsland(Counter, { trigger: { idle: { timeoutMs: "350" } } } as never),
    ).toThrow("timeoutMs as a number");
    expect(() => defineIsland(Counter, { trigger: { idle: { timeoutMs: 0 } } })).toThrow(
      "positive integer",
    );
    expect(() => defineIsland(Counter, { trigger: { idle: { timeoutMs: 1.5 } } })).toThrow(
      "positive integer",
    );
    expect(() => defineIsland(Counter, { trigger: { whenever: true } } as never)).toThrow(
      'unknown trigger key "whenever"',
    );
    expect(() => defineIsland(Counter, { trigger: {} } as never)).toThrow("trigger must be");
  });
});

describe("per-use hydrate override", () => {
  const LoadIsland = defineIsland(Counter, { trigger: "load" });
  const StaticIsland = defineIsland(Counter, { trigger: "none" });
  const islandInfo = new Map<object, { name: string; src: string }>([
    [LoadIsland.definition, { name: "Counter", src: "/assets/islands/Counter.js" }],
    [StaticIsland.definition, { name: "Static", src: "/assets/islands/Static.js" }],
  ]);

  it("overrides the definition trigger at the use site", () => {
    const page = renderPage(
      <div>
        <LoadIsland initial={1} />
        <LoadIsland initial={2} hydrate="visible" />
        <LoadIsland initial={3} hydrate={{ idle: { timeoutMs: 500 } }} />
      </div>,
      { islandInfo },
    );
    expect(page.islands.map((i) => i.trigger)).toEqual(["load", "visible", "idle:500"]);
    expect(page.bodyHtml).toContain('data-kamski-trigger="visible"');
    expect(page.bodyHtml).toContain('data-kamski-trigger="idle:500"');
    expect(page.islands[1]?.props).not.toContain("hydrate");
  });

  it("renders statically when the use site declares none", () => {
    const page = renderPage(<LoadIsland initial={1} hydrate="none" />, { islandInfo });
    expect(page.islands).toEqual([]);
    expect(page.bodyHtml).toContain("count 1");
    expect(page.bodyHtml).not.toContain("kamski-island");
  });

  it("refuses to enable hydration on a none definition", () => {
    expect(() => renderPage(<StaticIsland initial={1} hydrate="load" />, { islandInfo })).toThrow(
      "cannot enable hydration",
    );
    const page = renderPage(<StaticIsland initial={1} hydrate="none" />, { islandInfo });
    expect(page.bodyHtml).toContain("count 1");
  });

  it("validates the override declaration", () => {
    expect(() =>
      renderPage(<LoadIsland initial={1} hydrate={"whenever" as never} />, { islandInfo }),
    ).toThrow("island hydrate prop: unknown hydrate trigger");
    expect(() =>
      renderPage(<LoadIsland initial={1} hydrate={{ idle: { timeoutMs: 0 } }} />, { islandInfo }),
    ).toThrow("positive integer");
  });
});
