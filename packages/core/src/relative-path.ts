const RESERVED_FIRST_SEGMENTS: ReadonlySet<string> = new Set([".git", ".kamski", "node_modules"]);

export function normalizeRelativePath(
  subject: string,
  value: string,
  options?: { reservedFirstSegment?: boolean },
): string {
  if (value.startsWith("/") || value.includes("\\") || /^[A-Za-z]:/u.test(value)) {
    throw new Error(`${subject} must be a relative path: ${value}`);
  }
  const segments = value.split("/");
  if (segments.includes("..")) {
    throw new Error(`${subject} must not contain ".." segments: ${value}`);
  }
  const kept = segments.filter((segment) => segment !== "" && segment !== "."),
    normalized = kept.join("/");
  if (normalized.length === 0) {
    throw new Error(
      value === "" ? `${subject} must not be empty` : `${subject} must not be empty: ${value}`,
    );
  }
  const first = String(kept[0]);
  if (options?.reservedFirstSegment === true && RESERVED_FIRST_SEGMENTS.has(first)) {
    throw new Error(`${subject} must not be inside ${first}: ${value}`);
  }
  return normalized;
}
