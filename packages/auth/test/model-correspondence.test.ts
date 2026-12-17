import { describe, expect, it, vi } from "vite-plus/test";
import { sessionReadDecision } from "../src/session-sliding.ts";

describe("session model correspondence", () => {
  it("drives the model actions the implementation performs", async () => {
    vi.resetModules();
    const model = await import("../../../models/session.tla.ts");
    const step = (action: () => void): void => {
      action();
      expect(model.expiryWithinCap()).toBe(true);
    };
    step(() => {
      model.create();
    });
    step(() => {
      model.read(false);
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.read(false);
    });
    step(() => {
      model.read(true);
    });
    step(() => {
      model.update();
    });
    step(() => {
      model.rotate();
    });
    step(() => {
      model.read(false);
    });
    step(() => {
      model.destroy();
    });
    step(() => {
      model.read(false);
    });
    step(() => {
      model.create();
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.tick();
    });
    step(() => {
      model.read(false);
    });
    step(() => {
      model.update();
    });
  });

  it("matches the read decisions the model shares", () => {
    const sliding = { maxLifetimeMs: 5000, renewWithinMs: 1000, ttlSeconds: 2 };
    expect(
      sessionReadDecision({
        alreadyRenewed: false,
        expiresAt: 2000,
        now: 1500,
        remainingMs: 3500,
        sliding,
      }),
    ).toEqual({ kind: "renew", ttlSeconds: 2 });
    expect(
      sessionReadDecision({
        alreadyRenewed: false,
        expiresAt: 6000,
        now: 4500,
        remainingMs: 500,
        sliding,
      }),
    ).toEqual({ kind: "keep" });
    expect(
      sessionReadDecision({
        alreadyRenewed: false,
        expiresAt: 5000,
        now: 4500,
        remainingMs: 500,
        sliding,
      }),
    ).toEqual({ kind: "renew", ttlSeconds: 0.5 });
    expect(
      sessionReadDecision({
        alreadyRenewed: false,
        expiresAt: 6000,
        now: 5000,
        remainingMs: 0,
        sliding,
      }),
    ).toEqual({ kind: "cap-exceeded" });
    expect(
      sessionReadDecision({
        alreadyRenewed: true,
        expiresAt: 2000,
        now: 1500,
        remainingMs: 3500,
        sliding,
      }),
    ).toEqual({ kind: "keep" });
  });
});
