const RESERVED = new Set([".git", ".kamski", "node_modules"]);

export function normalizeRelativePath(
  name: string,
  value: string,
  options?: { reservedFirstSegment?: boolean },
): string {
  if (typeof value !== "string") {
    throw new TypeError(`${name} must be a relative path string`);
  }
  if (value.startsWith("/") || value.includes("\\") || /^[A-Za-z]:/u.test(value)) {
    throw new Error(`${name} must be a relative path: ${value}`);
  }
  const segments = value.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.includes("..")) {
    throw new Error(`${name} must not contain a .. segment: ${value}`);
  }
  if (segments.length === 0) {
    throw new Error(
      value === "" ? `${name} must not be empty` : `${name} must not be empty: ${value}`,
    );
  }
  if (
    options?.reservedFirstSegment === true &&
    segments.some((segment, index) => index === 0 && RESERVED.has(segment))
  ) {
    throw new Error(`${name} must not be inside ${segments[0]}: ${value}`);
  }
  return segments.join("/");
}
