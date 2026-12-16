import { describe, expect, it } from "vite-plus/test";
import { defineIsland } from "../src/render/island.ts";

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
