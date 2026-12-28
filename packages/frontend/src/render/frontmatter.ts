export interface FrontmatterResult {
  body: string;
  data: Record<string, unknown>;
}

const KEY_LINE = /^(?<key>[A-Za-z][A-Za-z0-9_-]*):(?: (?<value>.*))?$/u;

function fail(message: string, file: string | undefined, line: number): never {
  throw new Error(`frontmatter: ${message} (${file === undefined ? "" : `${file} `}line ${line})`);
}

function parseScalar(raw: string, file: string | undefined, line: number): unknown {
  const value = raw.trim();
  if (value.startsWith("[") || value.startsWith("{")) {
    fail(
      "flow collections are not supported in frontmatter: use a block list or nested keys",
      file,
      line,
    );
  }
  if (value.startsWith('"')) {
    try {
      return JSON.parse(value) as string;
    } catch {
      return fail("the double-quoted string is not closed", file, line);
    }
  }
  if (value.startsWith("'")) {
    if (value.length < 2 || !value.endsWith("'")) {
      fail("the single-quoted string is not closed", file, line);
    }
    return value.slice(1, -1).replaceAll("''", "'");
  }
  if (value === "true") {
    return true;
  }
  if (value === "false") {
    return false;
  }
  if (value === "null" || value === "~") {
    return null;
  }
  if (/^-?\d+(?:\.\d+)?$/u.test(value)) {
    return Number(value);
  }
  return value;
}

function setKey(args: {
  file: string | undefined;
  key: string;
  line: number;
  target: Record<string, unknown>;
  value: unknown;
}): void {
  const { file, key, line, target, value } = args;
  if (Object.hasOwn(target, key)) {
    fail(`duplicate key "${key}": keep one of the two entries`, file, line);
  }
  Object.defineProperty(target, key, {
    configurable: true,
    enumerable: true,
    value,
    writable: true,
  });
}

interface Line {
  indent: number;
  number: number;
  text: string;
}

interface ParserState {
  cursor: number;
  data: Record<string, unknown>;
  entries: Line[];
  file: string | undefined;
}

function collectEntries(lines: string[], close: number): Line[] {
  const entries: Line[] = [];
  for (let index = 1; index < close; index += 1) {
    const raw = lines[index] as string;
    if (raw.trim() !== "") {
      const indent = raw.length - raw.trimStart().length;
      entries.push({ indent, number: index + 1, text: raw.trim() });
    }
  }
  return entries;
}

function parseEntry(
  file: string | undefined,
  entry: Line,
): { key: string; value: string | undefined } {
  const match = KEY_LINE.exec(entry.text);
  if (match?.groups?.key === undefined) {
    if (/^[A-Za-z][A-Za-z0-9_-]*:\S/u.test(entry.text)) {
      fail('expected a space after ":" in a "key: value" line', file, entry.number);
    }
    fail('expected a "key: value" line', file, entry.number);
  }
  return { key: match.groups.key, value: match.groups.value };
}

function nestedLines(state: ParserState, entry: Line, key: string): Line[] {
  const nested: Line[] = [];
  while (state.cursor < state.entries.length && (state.entries[state.cursor] as Line).indent > 0) {
    nested.push(state.entries[state.cursor] as Line);
    state.cursor += 1;
  }
  if (nested.length === 0) {
    fail(
      `key "${key}" has no value: declare a scalar, a nested block, or a block list`,
      state.file,
      entry.number,
    );
  }
  for (const child of nested) {
    if (child.indent !== 2) {
      fail(
        "indentation does not match the surrounding block: nested entries indent by two spaces",
        state.file,
        child.number,
      );
    }
  }
  return nested;
}

function listValue(state: ParserState, nested: Line[]): unknown[] {
  const list: unknown[] = [];
  for (const child of nested) {
    if (!child.text.startsWith("-")) {
      fail("frontmatter lists hold one scalar per line", state.file, child.number);
    }
    const item = child.text.slice(1).trim();
    if (item === "") {
      fail(
        'frontmatter list item has no value: write a scalar after "- "',
        state.file,
        child.number,
      );
    }
    list.push(parseScalar(item, state.file, child.number));
  }
  return list;
}

function blockValue(state: ParserState, nested: Line[]): Record<string, unknown> {
  const block: Record<string, unknown> = {};
  for (const child of nested) {
    if (child.text.startsWith("-")) {
      fail("frontmatter lists hold one scalar per line", state.file, child.number);
    }
    const childEntry = parseEntry(state.file, child);
    if (childEntry.value === undefined || childEntry.value.trim() === "") {
      fail(
        `key "${childEntry.key}" has no value: frontmatter blocks nest at most one level`,
        state.file,
        child.number,
      );
    }
    setKey({
      file: state.file,
      key: childEntry.key,
      line: child.number,
      target: block,
      value: parseScalar(childEntry.value, state.file, child.number),
    });
  }
  return block;
}

function parseTopEntry(state: ParserState, entry: Line): void {
  if (entry.indent !== 0) {
    fail(
      "indentation does not match the surrounding block: top-level keys start at the left margin",
      state.file,
      entry.number,
    );
  }
  const { key, value } = parseEntry(state.file, entry);
  state.cursor += 1;
  if (value !== undefined && value.trim() !== "") {
    setKey({
      file: state.file,
      key,
      line: entry.number,
      target: state.data,
      value: parseScalar(value, state.file, entry.number),
    });
    return;
  }
  const nested = nestedLines(state, entry, key),
    nestedValue = (nested[0] as Line).text.startsWith("-")
      ? listValue(state, nested)
      : blockValue(state, nested);
  setKey({ file: state.file, key, line: entry.number, target: state.data, value: nestedValue });
}

export function parseFrontmatter(source: string, file?: string): FrontmatterResult {
  const lines = source.split("\n");
  if (lines[0]?.trimEnd() !== "---") {
    return { body: source, data: {} };
  }
  let close = -1;
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index]?.trimEnd() === "---") {
      close = index;
      break;
    }
  }
  if (close === -1) {
    fail("frontmatter is not closed: end it with a line holding only ---", file, 1);
  }
  const state: ParserState = {
    cursor: 0,
    data: {},
    entries: collectEntries(lines, close),
    file,
  };
  while (state.cursor < state.entries.length) {
    parseTopEntry(state, state.entries[state.cursor] as Line);
  }
  return { body: lines.slice(close + 1).join("\n"), data: state.data };
}
