export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function unknownKeyOf(
  value: object,
  known: Set<string> | readonly string[],
): string | undefined {
  for (const key of Object.keys(value)) {
    const isKnown = known instanceof Set ? known.has(key) : known.includes(key);
    if (!isKnown) {
      return key;
    }
  }
  return undefined;
}
