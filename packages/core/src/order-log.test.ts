import { describe, expect, it } from "vite-plus/test";
import { clearOrderLog, createOrderLog, recordOrder, shiftOrderLog } from "./order-log.ts";

describe("order log", () => {
  it("shifts recorded keys in order", () => {
    const log = createOrderLog(),
      entries = new Map([
        ["a", { order: 1 }],
        ["b", { order: 2 }],
      ]);
    recordOrder(log, entries, { key: "a", order: 1 });
    recordOrder(log, entries, { key: "b", order: 2 });
    expect(shiftOrderLog(log)).toEqual({ key: "a", order: 1 });
    expect(shiftOrderLog(log)).toEqual({ key: "b", order: 2 });
  });

  it("clears recorded keys", () => {
    const log = createOrderLog();
    recordOrder(log, new Map([["a", { order: 1 }]]), { key: "a", order: 1 });
    clearOrderLog(log);
    expect(log).toEqual({ head: 0, keys: [], seqs: [] });
  });

  it("compacts to the live entries past the record cap", () => {
    const log = createOrderLog(),
      entries = new Map([
        ["b", { order: 9000 }],
        ["a", { order: 8000 }],
      ]);
    for (let i = 0; i < 8193; i += 1) {
      recordOrder(log, entries, { key: "stale", order: i });
    }
    expect(log.keys).toEqual(["a", "b"]);
    expect(log.seqs).toEqual([8000, 9000]);
    expect(log.head).toBe(0);
  });

  it("drops the consumed prefix once it covers half the log", () => {
    const log = createOrderLog(),
      entries = new Map<string, { order: number }>();
    for (let i = 0; i < 2047; i += 1) {
      entries.set(`k${i}`, { order: i });
      recordOrder(log, entries, { key: `k${i}`, order: i });
    }
    for (let i = 0; i < 1024; i += 1) {
      shiftOrderLog(log);
    }
    recordOrder(log, entries, { key: "next", order: 2047 });
    expect(log.head).toBe(0);
    expect(log.keys[0]).toBe("k1024");
    expect(log.keys).toHaveLength(1024);
    expect(shiftOrderLog(log)).toEqual({ key: "k1024", order: 1024 });
  });

  it("drops the consumed prefix when the head overshoots the threshold", () => {
    const log = createOrderLog(),
      entries = new Map<string, { order: number }>();
    for (let i = 0; i < 3000; i += 1) {
      entries.set(`k${i}`, { order: i });
      recordOrder(log, entries, { key: `k${i}`, order: i });
    }
    for (let i = 0; i < 1500; i += 1) {
      shiftOrderLog(log);
    }
    recordOrder(log, entries, { key: "next", order: 3000 });
    expect(log.head).toBe(0);
    expect(log.keys[0]).toBe("k1500");
    expect(log.keys).toHaveLength(1501);
    expect(shiftOrderLog(log)).toEqual({ key: "k1500", order: 1500 });
  });
});
