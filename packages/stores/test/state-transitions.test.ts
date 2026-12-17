import { describe, expect, it } from "vite-plus/test";
import { expiryDue, expiryObserved, expiryReset } from "../src/expiry-tracker.ts";
import {
  consumeRateLimitWindow,
  peekRateLimitWindow,
  pruneRateLimitWindow,
  recordRateLimitWindow,
} from "../src/rate-limit-window.ts";
import {
  liveSessionEntry,
  sessionEntryAfterSet,
  sessionEntryAfterUpdate,
} from "../src/session-entry.ts";
import {
  bumpTagGenerations,
  initialTagGenerationState,
  MAX_TAG_GENERATIONS,
  TAG_GENERATION_EPOCH_SCALE,
  tagGenerationsMatch,
  tagGenerationsOf,
} from "../src/tag-generations.ts";

describe("expiry transitions", () => {
  it("observes only earlier expiries and resets from unknown values", () => {
    expect(expiryObserved(100, undefined)).toBe(100);
    expect(expiryObserved(100, 50)).toBe(50);
    expect(expiryObserved(100, 150)).toBe(100);
    expect(expiryDue(100, 100)).toBe(true);
    expect(expiryDue(100, 99)).toBe(false);
    expect(expiryReset(42)).toBe(42);
    expect(expiryReset(null)).toBe(Number.POSITIVE_INFINITY);
    expect(expiryReset("42")).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("tag generation transitions", () => {
  it("bumps each named tag once without mutating the previous state", () => {
    const initial = initialTagGenerationState(),
      next = bumpTagGenerations(initial, ["a", "b", "a"]);
    expect(initial.counts.size).toBe(0);
    expect(tagGenerationsOf(next, ["a", "b", "c"])).toEqual([1, 1, 0]);
    expect(tagGenerationsMatch(next, { snapshot: [1, 1], tags: ["a", "b"] })).toBe(true);
    expect(tagGenerationsMatch(next, { snapshot: [1, 2], tags: ["a", "b"] })).toBe(false);
    expect(bumpTagGenerations(next, []).counts.get("a")).toBe(1);
    expect(tagGenerationsOf(bumpTagGenerations(next, ["a"]), ["a"])).toEqual([2]);
  });

  it("rolls the epoch over instead of tracking more than the bounded tag set", () => {
    const counts = new Map<string, number>();
    for (let index = 0; index < MAX_TAG_GENERATIONS; index += 1) {
      counts.set(`tag-${index}`, 1);
    }
    const full = { counts, epoch: 3 },
      known = bumpTagGenerations(full, ["tag-0"]),
      rolled = bumpTagGenerations(full, ["new-tag"]);
    expect(known.epoch).toBe(3);
    expect(known.counts.get("tag-0")).toBe(2);
    expect(rolled.epoch).toBe(4);
    expect(rolled.counts.size).toBe(1);
    expect(tagGenerationsOf(rolled, ["new-tag", "tag-0"])).toEqual([
      4 * TAG_GENERATION_EPOCH_SCALE + 1,
      4 * TAG_GENERATION_EPOCH_SCALE,
    ]);
  });

  it("rolls the epoch over instead of letting a count reach the epoch scale", () => {
    const nearScale = {
        counts: new Map([
          ["a", TAG_GENERATION_EPOCH_SCALE - 1],
          ["b", 5],
        ]),
        epoch: 2,
      },
      rolled = bumpTagGenerations(nearScale, ["a"]);
    expect(rolled.epoch).toBe(3);
    expect(tagGenerationsOf(rolled, ["a", "b"])).toEqual([
      3 * TAG_GENERATION_EPOCH_SCALE + 1,
      3 * TAG_GENERATION_EPOCH_SCALE,
    ]);
    const small = {
        counts: new Map([
          ["a", 3],
          ["b", 2],
        ]),
        epoch: 0,
      },
      smallRolled = bumpTagGenerations(small, ["b", "a"], { epochScale: 4, maxTracked: 2 });
    expect(smallRolled.epoch).toBe(1);
    expect(tagGenerationsOf(smallRolled, ["a", "b"], 4)).toEqual([5, 4]);
    expect(
      tagGenerationsOf(
        bumpTagGenerations(small, ["b"], { epochScale: 4, maxTracked: 2 }),
        ["a", "b"],
        4,
      ),
    ).toEqual([3, 3]);
  });

  it("keeps the same shape at the small limits the model checker explores", () => {
    const first = bumpTagGenerations(initialTagGenerationState(), ["a", "b"], { maxTracked: 2 }),
      snapshot = tagGenerationsOf(first, ["a", "b"], 4),
      rolled = bumpTagGenerations(first, ["c"], { maxTracked: 2 });
    expect(snapshot).toEqual([1, 1]);
    expect(rolled.epoch).toBe(1);
    expect(tagGenerationsOf(rolled, ["a", "b", "c"], 4)).toEqual([4, 4, 5]);
    expect(tagGenerationsMatch(rolled, { epochScale: 4, snapshot, tags: ["a", "b"] })).toBe(false);
    expect(tagGenerationsMatch(first, { epochScale: 4, snapshot, tags: ["a", "b"] })).toBe(true);
  });
});

describe("rate limit window transitions", () => {
  it("prunes, consumes, peeks, and records as values", () => {
    const state = [10, 50, 90],
      options = { limit: 2, now: 40, windowMs: 100 };
    expect(pruneRateLimitWindow(state, 40)).toEqual([50, 90]);
    expect(state).toEqual([10, 50, 90]);
    const denied = consumeRateLimitWindow(state, options);
    expect(denied.state).toEqual([50, 90]);
    expect(denied.decision).toEqual({
      allowed: false,
      remaining: 0,
      resetAt: 50,
      retryAfterMs: 10,
    });
    const allowed = consumeRateLimitWindow([10], options);
    expect(allowed.state).toEqual([140]);
    expect(allowed.decision.allowed).toBe(true);
    expect(peekRateLimitWindow([], options)).toEqual({
      decision: { allowed: true, remaining: 2, resetAt: null, retryAfterMs: 0 },
      state: [],
    });
    expect(peekRateLimitWindow(state, options).state).toEqual([50, 90]);
    expect(recordRateLimitWindow(state, { now: 40, windowMs: 100 })).toEqual([50, 90, 140]);
  });
});

describe("session entry transitions", () => {
  it("keeps live entries, drops expired entries, and updates only present entries", () => {
    const live = { data: "a", expiresAt: 100 },
      expired = { data: "b", expiresAt: 40 },
      eternal = { data: "c", expiresAt: undefined };
    expect(liveSessionEntry(undefined, 50)).toBeUndefined();
    expect(liveSessionEntry(live, 50)).toBe(live);
    expect(liveSessionEntry(expired, 50)).toBeUndefined();
    expect(liveSessionEntry(eternal, 50)).toBe(eternal);
    expect(sessionEntryAfterSet("d", 50, { ttlSeconds: 2 })).toEqual({
      data: "d",
      expiresAt: 2050,
    });
    expect(sessionEntryAfterSet("d", 50, undefined)).toEqual({
      data: "d",
      expiresAt: undefined,
    });
    expect(
      sessionEntryAfterUpdate(live, { data: "e", now: 50, options: { ttlSeconds: 1 } }),
    ).toEqual({
      entry: { data: "e", expiresAt: 1050 },
      updated: true,
    });
    expect(sessionEntryAfterUpdate(expired, { data: "e", now: 50, options: undefined })).toEqual({
      entry: undefined,
      updated: false,
    });
    expect(sessionEntryAfterUpdate(undefined, { data: "e", now: 50, options: undefined })).toEqual({
      entry: undefined,
      updated: false,
    });
  });
});
