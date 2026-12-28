export function checkSchemaVersion(options: {
  current: unknown;
  kind: "d1" | "sqlite";
  name: string;
  supported: number;
}): number {
  const { current, kind, name, supported } = options;
  if (typeof current !== "number" || !Number.isInteger(current) || current < 0) {
    throw new Error(`kamski ${kind} schema "${name}" version must be a non-negative integer`);
  }
  if (current > supported) {
    throw new Error(
      `kamski ${kind} schema "${name}" is at version ${current}, newer than the supported version ${supported}`,
    );
  }
  return current;
}
