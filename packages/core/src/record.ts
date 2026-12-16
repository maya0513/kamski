export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function deepFreezePlain<T>(value: T): T {
  const seen = new WeakSet<object>();
  const visit = (current: unknown): void => {
    if (typeof current !== "object" || current === null || seen.has(current)) {
      return;
    }
    if (!Array.isArray(current)) {
      const prototype: unknown = Object.getPrototypeOf(current);
      if (prototype !== Object.prototype && prototype !== null) {
        return;
      }
    }
    seen.add(current);
    for (const child of Object.values(current)) {
      visit(child);
    }
    Object.freeze(current);
  };
  visit(value);
  return value;
}
