export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function deepFreezePlain<T>(value: T): T {
  const seen = new WeakSet<object>();
  const visit = (current: unknown): void => {
    if (typeof current !== "object" || current === null || seen.has(current)) {
      return;
    }
    const prototype: unknown = Object.getPrototypeOf(current);
    const plain = Array.isArray(current)
      ? prototype === Array.prototype
      : prototype === Object.prototype || prototype === null;
    if (!plain) {
      return;
    }
    seen.add(current);
    for (const descriptor of Object.values(Object.getOwnPropertyDescriptors(current))) {
      if (descriptor.enumerable === true && "value" in descriptor) {
        visit(descriptor.value);
      }
    }
    Object.freeze(current);
  };
  visit(value);
  return value;
}
