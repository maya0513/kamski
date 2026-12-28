const MUTABLE = Symbol.for("kamski.mutable");

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlain(value: object): boolean {
  if (Array.isArray(value)) {
    return Object.getPrototypeOf(value) === Array.prototype;
  }
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function mutable<T extends object>(value: T): T {
  const candidate: unknown = value;
  if (typeof candidate !== "object" || candidate === null) {
    throw new TypeError("mutable: declare mutable ctx state with an object or array value");
  }
  if (Object.isFrozen(value)) {
    throw new Error("mutable value is already frozen");
  }
  Object.defineProperty(value, MUTABLE, { configurable: true, value: true });
  return value;
}

export function deepFreezePlain<T>(value: T, options?: { respectMutable?: boolean }): T {
  const respect = options?.respectMutable !== false;
  const seen = new WeakSet<object>();
  const visit = (current: unknown): void => {
    if (typeof current !== "object" || current === null || seen.has(current)) {
      return;
    }
    if (!isPlain(current) || (respect && Reflect.get(current, MUTABLE) === true)) {
      return;
    }
    seen.add(current);
    for (const key of Object.keys(current)) {
      const descriptor = Object.getOwnPropertyDescriptor(current, key);
      if (descriptor !== undefined && "value" in descriptor) {
        visit(descriptor.value);
      }
    }
    Object.freeze(current);
  };
  visit(value);
  return value;
}
