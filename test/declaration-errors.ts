import { expect } from "vite-plus/test";

function thrown(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("expected the declaration to throw");
}

export function expectTypeError(run: () => unknown): void {
  expect(thrown(run)).toBeInstanceOf(TypeError);
}

export function expectPlainError(run: () => unknown): void {
  const error = thrown(run);
  expect(error).toBeInstanceOf(Error);
  expect(error).not.toBeInstanceOf(TypeError);
}
