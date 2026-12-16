export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const MUTABLE_MARKER = Symbol.for("kamski.mutable");

export function mutable<T extends object>(value: T): T {
  const candidate: unknown = value;
  if (typeof candidate !== "object" || candidate === null) {
    throw new TypeError("mutable: declare mutable ctx state with an object or array value");
  }
  if (Object.isFrozen(value)) {
    throw new Error("mutable: the value is already frozen: declare it mutable before it is frozen");
  }
  Object.defineProperty(value, MUTABLE_MARKER, { value: true });
  return value;
}

export function deepFreezePlain<T>(value: T, options?: { respectMutable?: boolean }): T {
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
    if (options?.respectMutable !== false && Reflect.get(current, MUTABLE_MARKER) === true) {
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
