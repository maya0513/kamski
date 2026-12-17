import { expect } from "vite-plus/test";

export async function expectPending(promise: Promise<unknown>): Promise<void> {
  let settled = false;
  const observed = promise.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  expect(observed).toBeInstanceOf(Promise);
  await new Promise<void>((resolvePromise) => {
    setTimeout(resolvePromise, 10);
  });
  expect(settled).toBe(false);
}

export async function flush(rounds = 1): Promise<void> {
  if (rounds === 0) {
    return;
  }
  await new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
  await flush(rounds - 1);
}

export async function sequentially<T>(
  items: readonly T[],
  run: (item: T) => Promise<void>,
): Promise<void> {
  const [first, ...rest] = items;
  if (first === undefined) {
    return;
  }
  await run(first);
  await sequentially(rest, run);
}
