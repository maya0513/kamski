import { describe, expect, it } from "vite-plus/test";
import { earliestFromD1Batch, ExpiryTracker } from "../src/expiry-tracker.ts";
import { mediaEssence } from "../src/media-type.ts";
import { isRecord } from "../src/record.ts";
import { checkSchemaVersion } from "../src/schema-version.ts";

describe("mediaEssence", () => {
  it("extracts the essence of a content type", () => {
    expect(mediaEssence("application/json")).toBe("application/json");
    expect(mediaEssence(null)).toBe("");
    expect(mediaEssence("Text/HTML; charset=utf-8")).toBe("text/html");
    expect(mediaEssence("image/png")).toBe("image/png");
  });
});

describe("isRecord", () => {
  it("accepts plain objects only", () => {
    expect(isRecord({})).toBe(true);
    expect(isRecord(null)).toBe(false);
    expect(isRecord([])).toBe(false);
    expect(isRecord("x")).toBe(false);
  });
});

describe("ExpiryTracker", () => {
  it("tracks the earliest observed expiry", () => {
    const tracker = new ExpiryTracker();
    expect(tracker.isDue(1000)).toBe(false);
    tracker.observe(undefined);
    expect(tracker.isDue(1000)).toBe(false);
    tracker.observe(500);
    tracker.observe(900);
    expect(tracker.isDue(499)).toBe(false);
    expect(tracker.isDue(500)).toBe(true);
    tracker.reset(2000);
    expect(tracker.isDue(1000)).toBe(false);
    tracker.reset("later");
    expect(tracker.isDue(Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it("reads the earliest value from a D1 batch", () => {
    expect(earliestFromD1Batch([])).toBeUndefined();
    expect(earliestFromD1Batch([{ results: [] }])).toBeUndefined();
    expect(
      earliestFromD1Batch([{ results: [{ earliest: 1 }] }, { results: [{ earliest: 2 }] }]),
    ).toBe(2);
  });
});

describe("checkSchemaVersion", () => {
  it("accepts readable versions up to the supported one", () => {
    expect(checkSchemaVersion({ current: 0, kind: "sqlite", name: "t", supported: 2 })).toBe(0);
    expect(checkSchemaVersion({ current: 2, kind: "d1", name: "t", supported: 2 })).toBe(2);
  });

  it("rejects unreadable and newer versions", () => {
    expect(() =>
      checkSchemaVersion({ current: "1", kind: "sqlite", name: "t", supported: 2 }),
    ).toThrow("unreadable version");
    expect(() =>
      checkSchemaVersion({ current: 1.5, kind: "sqlite", name: "t", supported: 2 }),
    ).toThrow("unreadable version");
    expect(() => checkSchemaVersion({ current: -1, kind: "d1", name: "t", supported: 2 })).toThrow(
      "unreadable version",
    );
    expect(() => checkSchemaVersion({ current: 3, kind: "d1", name: "t", supported: 2 })).toThrow(
      "newer than the supported version",
    );
  });
});
