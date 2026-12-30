const pendingAfter = new Set<Promise<void>>();
const drainWaiters: (() => void)[] = [];

function checkAfterDrain(): void {
  if (pendingAfter.size === 0) {
    for (const resolve of drainWaiters.splice(0)) {
      resolve();
    }
  }
}

export function trackAfter(promise: Promise<void>): void {
  pendingAfter.add(promise);
  void promise.then(() => {
    pendingAfter.delete(promise);
    checkAfterDrain();
  });
}

export async function drainAfterBestEffort(timeoutMs = 10_000): Promise<void> {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1) {
    throw new Error("drainAfterBestEffort timeoutMs must be a positive integer");
  }
  if (pendingAfter.size === 0) {
    return;
  }
  const state: { timer: ReturnType<typeof setTimeout> | null } = { timer: null };
  await Promise.race([
    new Promise<void>((resolvePromise) => {
      drainWaiters.push(resolvePromise);
    }),
    new Promise<void>((resolvePromise) => {
      state.timer = setTimeout(resolvePromise, timeoutMs);
      state.timer.unref();
    }),
  ]);
  clearTimeout(state.timer as ReturnType<typeof setTimeout>);
}

export function pendingAfterCount(): number {
  return pendingAfter.size;
}
