export interface Frontmatter {
  data: Record<string, unknown>;
  body: string;
}

const KEY_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/u;
const NUMBER_PATTERN = /^-?\d+(?:\.\d+)?$/u;

export function parseFrontmatter(source: string, file?: string): Frontmatter {
  if (source !== "---" && !source.startsWith("---\n")) {
    return { data: {}, body: source };
  }
  const close = source.indexOf("\n---\n", 3);
  const closeAtEnd = close === -1 && source.endsWith("\n---") ? source.length - 4 : -1;
  const boundary = close === -1 ? closeAtEnd : close;
  if (boundary === -1) {
    throw frontmatterError(
      file,
      1,
      "frontmatter is not closed: end it with a line holding only ---",
    );
  }
  const data = parseBlock(source.slice(4, boundary).split("\n"), file, 2);
  return { data, body: close === -1 ? "" : source.slice(close + 5) };
}

function parseBlock(
  lines: string[],
  file: string | undefined,
  firstLine: number,
): Record<string, unknown> {
  const parseEntryAt = (i: number, raw: string): ParsedEntry => {
    const lineNo = firstLine + i;
    const { key, rest } = splitKey(raw, file, lineNo);
    if (rest !== "") {
      return { key, value: parseScalar(rest, file, lineNo), lineNo, next: i + 1 };
    }
    const nested: string[] = [];
    let j = i + 1;
    let next = lines[j];
    while (next !== undefined) {
      if (next.trim() === "") {
        const following = lines.slice(j + 1).find((candidate) => candidate.trim() !== "");
        if (following === undefined || !following.startsWith("  ") || following.startsWith("   ")) {
          break;
        }
        nested.push("");
        j += 1;
      } else if (!next.startsWith("  ") || next.startsWith("   ")) {
        break;
      } else {
        nested.push(next.slice(2));
        j += 1;
      }
      next = lines[j];
    }
    const content = nested
      .map((nestedRaw, offset) => ({ raw: nestedRaw, lineNo: lineNo + 1 + offset }))
      .filter((entry) => entry.raw.trim() !== "");
    const [firstContent, ...restContent] = content;
    if (firstContent === undefined) {
      throw frontmatterError(
        file,
        lineNo,
        `key "${key}" has no value: write a value after ":", or nest a list or map under it`,
      );
    }
    return { key, value: parseNested(firstContent, restContent, file), lineNo, next: j };
  };
  const data: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  let skipUntil = 0;
  for (const [i, raw] of lines.entries()) {
    if (i >= skipUntil && raw.trim() !== "") {
      if (raw.startsWith(" ") || raw.startsWith("\t")) {
        throw frontmatterError(
          file,
          firstLine + i,
          "indentation does not match the surrounding block: top-level keys start at the left margin",
        );
      }
      const entry = parseEntryAt(i, raw);
      if (Object.hasOwn(data, entry.key)) {
        throw frontmatterError(
          file,
          entry.lineNo,
          `duplicate key "${entry.key}": keep one of the two entries`,
        );
      }
      data[entry.key] = entry.value;
      skipUntil = entry.next;
    }
  }
  return data;
}

interface ParsedEntry {
  key: string;
  value: unknown;
  lineNo: number;
  next: number;
}

interface NestedLine {
  raw: string;
  lineNo: number;
}

function parseNested(
  firstContent: NestedLine,
  restContent: NestedLine[],
  file: string | undefined,
): Record<string, unknown> | unknown[] {
  const lines = [firstContent, ...restContent];
  if (firstContent.raw === "-" || firstContent.raw.startsWith("- ")) {
    const items: unknown[] = [];
    for (const { raw, lineNo } of lines) {
      if (raw !== "-" && !raw.startsWith("- ")) {
        throw frontmatterError(
          file,
          lineNo,
          'frontmatter lists hold one scalar per line: start each item with "- "',
        );
      }
      const token = raw === "-" ? "" : raw.slice(2).trim();
      if (token === "") {
        throw frontmatterError(
          file,
          lineNo,
          'frontmatter list item has no value: write a scalar after "- "',
        );
      }
      items.push(parseScalar(token, file, lineNo));
    }
    return items;
  }
  const map: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const { raw, lineNo } of lines) {
    const { key, rest } = splitKey(raw, file, lineNo);
    if (Object.hasOwn(map, key)) {
      throw frontmatterError(file, lineNo, `duplicate key "${key}": keep one of the two entries`);
    }
    if (rest === "") {
      throw frontmatterError(
        file,
        lineNo,
        "frontmatter maps nest at most one level: write a scalar value for this key",
      );
    }
    map[key] = parseScalar(rest, file, lineNo);
  }
  return map;
}

function splitKey(
  raw: string,
  file: string | undefined,
  lineNo: number,
): { key: string; rest: string } {
  const colon = raw.indexOf(":");
  const key = colon === -1 ? "" : raw.slice(0, colon);
  if (!KEY_PATTERN.test(key)) {
    throw frontmatterError(file, lineNo, 'expected a "key: value" line');
  }
  const after = raw.slice(colon + 1);
  if (after !== "" && !after.startsWith(" ")) {
    throw frontmatterError(file, lineNo, 'expected a space after ":" in "key: value"');
  }
  return { key, rest: after.trim() };
}

function parseScalar(token: string, file: string | undefined, lineNo: number): unknown {
  if (token.startsWith('"')) {
    return parseJsonString(token, file, lineNo);
  }
  if (token.startsWith("'")) {
    if (token.length < 2 || !token.endsWith("'")) {
      throw frontmatterError(file, lineNo, "the single-quoted string is not closed");
    }
    return token.slice(1, -1).replaceAll("''", "'");
  }
  if (token === "true") {
    return true;
  }
  if (token === "false") {
    return false;
  }
  if (token === "null" || token === "~") {
    return null;
  }
  if (NUMBER_PATTERN.test(token)) {
    return Number(token);
  }
  if (token.startsWith("[") || token.startsWith("{")) {
    throw frontmatterError(
      file,
      lineNo,
      'lists and inline maps are not supported in frontmatter: write a list with "- " lines, or a nested map',
    );
  }
  return token;
}

function parseJsonString(token: string, file: string | undefined, lineNo: number): string {
  const attempt = (): unknown => {
    try {
      return JSON.parse(token);
    } catch {
      return undefined;
    }
  };
  const parsed = attempt();
  if (typeof parsed !== "string") {
    throw frontmatterError(
      file,
      lineNo,
      "the double-quoted string is not closed or carries an invalid escape",
    );
  }
  return parsed;
}

function frontmatterError(file: string | undefined, line: number, message: string): Error {
  const where = file === undefined ? `line ${line}` : `${file} line ${line}`;
  return new Error(`frontmatter: ${message} (${where})`);
}
