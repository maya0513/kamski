export function assertPositiveInteger(subject: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${subject} must be a positive integer`);
  }
}

export function assertKnownKeys(
  value: Record<string, unknown>,
  allowed: readonly string[],
  where: string,
): void {
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) {
      throw new Error(
        `${where} has an unknown field "${key}": known fields are ${allowed.join(", ")}`,
      );
    }
  }
}
