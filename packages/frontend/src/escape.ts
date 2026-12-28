export function firstCodePoint(char: string): number {
  return char.codePointAt(0) as number;
}

const TEXT_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
};

const ATTR_ESCAPES: Record<string, string> = {
  ...TEXT_ESCAPES,
  '"': "&quot;",
};

export function escapeText(value: string): string {
  return value.replaceAll(/[&<>]/gu, (char) => TEXT_ESCAPES[char] as string);
}

export function escapeAttr(value: string): string {
  return value.replaceAll(/[&<>"]/gu, (char) => ATTR_ESCAPES[char] as string);
}

export function escapeXml(value: string): string {
  return escapeAttr(value.replaceAll(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/gu, ""));
}

export function lastPathSegment(path: string): string {
  let last = "";
  for (const segment of path.replaceAll("\\", "/").split("/")) {
    last = segment;
  }
  return last;
}

export function lastPart(value: string, separator: string): string {
  let last = "";
  for (const part of value.split(separator)) {
    last = part;
  }
  return last;
}

export function firstPathSegment(pathname: string): string {
  for (const segment of pathname.split("/")) {
    if (segment !== "") {
      return segment;
    }
  }
  return "";
}
