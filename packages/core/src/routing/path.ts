export type Segment =
  | { kind: "static"; value: string }
  | { kind: "param"; name: string }
  | { kind: "rest"; name: string };

const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/u;

function parseSegment(raw: string, path: string, names: Set<string>): Segment {
  if (raw.startsWith("[...") && raw.endsWith("]")) {
    const name = raw.slice(4, -1);
    if (!PARAM_NAME.test(name)) {
      throw new Error(`invalid param name in path: ${path}`);
    }
    if (names.has(name)) {
      throw new Error(`duplicate param name in path: ${path}`);
    }
    names.add(name);
    return { kind: "rest", name };
  }
  if (raw.startsWith("[") && raw.endsWith("]")) {
    const name = raw.slice(1, -1);
    if (!PARAM_NAME.test(name)) {
      throw new Error(`invalid param name in path: ${path}`);
    }
    if (names.has(name)) {
      throw new Error(`duplicate param name in path: ${path}`);
    }
    names.add(name);
    return { kind: "param", name };
  }
  if (raw.includes("[") || raw.includes("]")) {
    throw new Error(`malformed segment in path: ${path}`);
  }
  return { kind: "static", value: raw };
}

export function parsePath(path: string): Segment[] {
  if (!path.startsWith("/")) {
    throw new Error(`path must start with "/": ${path}`);
  }
  const raws = path.split("/").filter((raw) => raw.length > 0),
    segments: Segment[] = [],
    names = new Set<string>();
  for (const [index, raw] of raws.entries()) {
    const segment = parseSegment(raw, path, names);
    if (segment.kind === "rest" && index !== raws.length - 1) {
      throw new Error(`rest segment must be last in path: ${path}`);
    }
    segments.push(segment);
  }
  return segments;
}
