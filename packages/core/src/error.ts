export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function unknownKeyOf(
  value: object,
  known: ReadonlySet<string> | readonly string[],
): string | undefined {
  const knownSet = known instanceof Set ? known : new Set(known);
  for (const key of Object.keys(value)) {
    if (!knownSet.has(key)) {
      return key;
    }
  }
  return undefined;
}
