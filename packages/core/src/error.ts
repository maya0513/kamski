export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function unknownKeyOf(
  value: object,
  known: ReadonlySet<string> | readonly string[],
): string | undefined {
  const knownSet = known instanceof Set ? known : new Set(known);
  return Object.keys(value).find((key) => !knownSet.has(key));
}
