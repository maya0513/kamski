import { setOwn } from "./schema.ts";

export function cloneDefault(value: unknown, seen = new WeakMap<object, unknown>()): unknown {
  if (Array.isArray(value)) {
    const existing = seen.get(value);
    if (existing !== undefined) {
      return existing;
    }
    const copy: unknown[] = [];
    copy.length = value.length;
    seen.set(value, copy);
    for (const [index, entry] of value.entries()) {
      if (Object.hasOwn(value, index)) {
        copy[index] = cloneDefault(entry, seen);
      }
    }
    return copy;
  }
  if (typeof value === "object" && value !== null) {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      // A File, Date, Map, or other class instance cannot be rebuilt from
      // Its own enumerable entries; an empty plain object would silently
      // Change the declared default's type.
      return value;
    }
    const existing = seen.get(value);
    if (existing !== undefined) {
      return existing;
    }
    const copy: Record<string, unknown> = {};
    seen.set(value, copy);
    for (const [key, entry] of Object.entries(value)) {
      setOwn(copy, key, cloneDefault(entry, seen));
    }
    return copy;
  }
  return value;
}
