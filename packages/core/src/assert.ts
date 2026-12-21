export function assertPositiveInteger(subject: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${subject} must be a positive integer`);
  }
}

export function assertKnownKeys(args: {
  allowed: readonly string[];
  noun?: string;
  value: object;
  where: string;
}): void {
  const noun = args.noun ?? "field";
  for (const key of Object.keys(args.value)) {
    if (!args.allowed.includes(key)) {
      throw new Error(
        `${args.where} has an unknown ${noun} "${key}": known ${noun}s are ${args.allowed.join(", ")}`,
      );
    }
  }
}
