import { unknownKeyOf } from "./error.ts";

export function assertPositiveInteger(name: string, value: unknown): asserts value is number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive integer`);
  }
}

export function assertKnownKeys(options: {
  allowed: readonly string[];
  noun?: string;
  value: object;
  where: string;
}): void {
  const unknown = unknownKeyOf(options.value, options.allowed);
  if (unknown !== undefined) {
    throw new Error(
      `${options.where} has an unknown ${options.noun ?? "field"} "${unknown}": known fields are ${options.allowed.join(", ")}`,
    );
  }
}
