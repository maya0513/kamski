import { describe, expect, it } from "vite-plus/test";
import {
  createDevTestState,
  devTestState,
  noteDevBroadcast,
  registerDevTestState,
} from "../src/dev/dev-test-state.ts";

describe("dev test state", () => {
  it("registers state for a server and counts broadcasts by context", () => {
    const server = {},
      context = {},
      state = createDevTestState();
    registerDevTestState(server, context, state);
    expect(devTestState(server)).toBe(state);
    noteDevBroadcast(context);
    noteDevBroadcast({});
    expect(state.broadcasts).toBe(1);
  });

  it("throws for an unregistered server", () => {
    expect(() => devTestState({})).toThrow("not registered");
  });
});
