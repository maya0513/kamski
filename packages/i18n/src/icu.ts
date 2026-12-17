import { dateFormatter, numberFormatter, pluralRules } from "./format.ts";

export type MessageValues = Record<string, string | number | Date>;

export type MessageNode =
  | { kind: "text"; value: string }
  | { kind: "argument"; name: string }
  | { kind: "number"; name: string; style: string | undefined }
  | { kind: "date"; name: string; style: string | undefined; time: boolean }
  | {
      kind: "choice";
      name: string;
      mode: "plural" | "selectordinal" | "select";
      offset: number;
      options: Map<string, MessageNode[]>;
      other: MessageNode[];
    }
  | { kind: "pound" };

const NAME_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;
const DATE_STYLES = new Set(["short", "medium", "long", "full"]);

interface ParserState {
  pos: number;
  source: string;
}

function parserError(state: ParserState, reason: string): Error {
  return new Error(`kamski i18n: invalid message at character ${state.pos}: ${reason}`);
}

function peekChar(state: ParserState): string {
  return state.source.charAt(state.pos);
}

function skipSpaces(state: ParserState): void {
  while (peekChar(state) === " ") {
    state.pos += 1;
  }
}

function parseMessage(state: ParserState, nested: boolean): MessageNode[] {
  const nodes: MessageNode[] = [];
  let text = "";
  const flush = (): void => {
    if (text.length > 0) {
      nodes.push({ kind: "text", value: text });
      text = "";
    }
  };
  while (state.pos < state.source.length) {
    const ch = peekChar(state);
    if (ch === "}") {
      if (!nested) {
        throw parserError(state, "unmatched }");
      }
      flush();
      return nodes;
    }
    if (ch === "{") {
      flush();
      nodes.push(parseArgument(state));
    } else if (ch === "#") {
      flush();
      nodes.push({ kind: "pound" });
      state.pos += 1;
    } else if (ch === "'") {
      text += parseApostrophe(state);
    } else {
      text += ch;
      state.pos += 1;
    }
  }
  if (nested) {
    throw parserError(state, "unclosed {");
  }
  flush();
  return nodes;
}

function parseApostrophe(state: ParserState): string {
  const next = state.source.charAt(state.pos + 1);
  if (next === "'") {
    state.pos += 2;
    return "'";
  }
  if (next !== "{" && next !== "}" && next !== "#" && next !== "|") {
    state.pos += 1;
    return "'";
  }
  state.pos += 1;
  let out = "";
  while (state.pos < state.source.length) {
    const ch = peekChar(state);
    if (ch === "'" && state.source.charAt(state.pos + 1) !== "'") {
      state.pos += 1;
      return out;
    }
    out += ch === "'" ? "'" : ch;
    state.pos += ch === "'" ? 2 : 1;
  }
  return out;
}

function readWord(state: ParserState, stop: string): string {
  const start = state.pos;
  while (state.pos < state.source.length && !stop.includes(peekChar(state))) {
    state.pos += 1;
  }
  return state.source.slice(start, state.pos).trim();
}

function parseArgument(state: ParserState): MessageNode {
  state.pos += 1;
  skipSpaces(state);
  const name = readWord(state, ",}");
  if (!NAME_PATTERN.test(name)) {
    throw parserError(state, `argument name must be an identifier: ${JSON.stringify(name)}`);
  }
  skipSpaces(state);
  if (peekChar(state) === "}") {
    state.pos += 1;
    return { kind: "argument", name };
  }
  if (peekChar(state) !== ",") {
    throw parserError(state, `expected , or } after argument ${name}`);
  }
  state.pos += 1;
  skipSpaces(state);
  const type = readWord(state, ",}");
  skipSpaces(state);
  if (type === "number" || type === "date" || type === "time") {
    const style = peekChar(state) === "," ? readStyle(state, name) : undefined;
    if (peekChar(state) !== "}") {
      throw parserError(state, `unclosed argument ${name}`);
    }
    state.pos += 1;
    if (type === "number") {
      assertNumberStyle(state, style);
      return { kind: "number", name, style };
    }
    if (style !== undefined && !DATE_STYLES.has(style)) {
      throw parserError(state, `date/time style must be short, medium, long, or full: ${style}`);
    }
    return { kind: "date", name, style, time: type === "time" };
  }
  if (type === "plural" || type === "selectordinal" || type === "select") {
    if (peekChar(state) !== ",") {
      throw parserError(state, `${type} argument ${name} must declare options`);
    }
    state.pos += 1;
    return parseChoice(state, name, type);
  }
  throw parserError(state, `unknown argument type ${JSON.stringify(type)} for ${name}`);
}

function readStyle(state: ParserState, name: string): string {
  state.pos += 1;
  const style = readWord(state, "}");
  if (style.length === 0) {
    throw parserError(state, `empty style for argument ${name}`);
  }
  return style;
}

function parseChoice(
  state: ParserState,
  name: string,
  mode: "plural" | "selectordinal" | "select",
): MessageNode {
  let offset = 0;
  skipSpaces(state);
  if (mode !== "select" && state.source.startsWith("offset:", state.pos)) {
    state.pos += "offset:".length;
    const raw = readWord(state, " ");
    offset = Number(raw);
    if (!Number.isInteger(offset) || offset < 0) {
      throw parserError(state, `plural offset must be a non-negative integer: ${raw}`);
    }
  }
  const options = new Map<string, MessageNode[]>();
  for (;;) {
    skipSpaces(state);
    if (peekChar(state) === "}") {
      state.pos += 1;
      break;
    }
    if (state.pos >= state.source.length) {
      throw parserError(state, `unclosed ${mode} argument ${name}`);
    }
    const selector = readWord(state, "{ ");
    skipSpaces(state);
    if (peekChar(state) !== "{") {
      throw parserError(state, `option ${JSON.stringify(selector)} of ${name} must start with {`);
    }
    assertSelector(state, mode, selector);
    if (options.has(selector)) {
      throw parserError(state, `duplicate option ${selector} for ${name}`);
    }
    state.pos += 1;
    options.set(selector, parseMessage(state, true));
    state.pos += 1;
  }
  const other = options.get("other");
  if (other === undefined) {
    throw parserError(state, `${mode} argument ${name} must declare an other option`);
  }
  return { kind: "choice", mode, name, offset, options, other };
}

function assertNumberStyle(state: ParserState, style: string | undefined): void {
  if (style === undefined || style === "integer" || style === "percent") {
    return;
  }
  const currency = /^(?:::)?currency\/(?<code>[A-Za-z]{3})$/u.exec(style);
  if (currency !== null) {
    return;
  }
  if (style === "::percent" || style === "::integer") {
    return;
  }
  throw parserError(
    state,
    `number style must be integer, percent, or currency/XXX: ${JSON.stringify(style)}`,
  );
}

function assertSelector(state: ParserState, mode: string, selector: string): void {
  if (mode === "select") {
    if (!/^[A-Za-z0-9_-]+$/u.test(selector)) {
      throw parserError(state, `invalid select option: ${JSON.stringify(selector)}`);
    }
    return;
  }
  if (/^=-?\d+(?:\.\d+)?$/u.test(selector)) {
    return;
  }
  if (!["zero", "one", "two", "few", "many", "other"].includes(selector)) {
    throw parserError(state, `invalid plural option: ${JSON.stringify(selector)}`);
  }
}

export function parseIcuMessage(source: string): MessageNode[] {
  return parseMessage({ pos: 0, source }, false);
}

export function messageValue(values: MessageValues, name: string): string | number | Date {
  const value = values[name];
  if (value === undefined) {
    throw new Error(
      `kamski i18n: missing value for argument ${JSON.stringify(name)}: pass it in the values object`,
    );
  }
  return value;
}

function numberValue(values: MessageValues, name: string): number {
  const value = messageValue(values, name);
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`kamski i18n: argument ${JSON.stringify(name)} must be a finite number`);
  }
  return value;
}

function formatNumberNode(locale: string, value: number, style: string | undefined): string {
  if (style === "integer" || style === "::integer") {
    return numberFormatter(locale, { maximumFractionDigits: 0 }).format(value);
  }
  if (style === "percent" || style === "::percent") {
    return numberFormatter(locale, { style: "percent" }).format(value);
  }
  if (style !== undefined) {
    const currency = style.replace(/^::/u, "").slice("currency/".length).toUpperCase();
    return numberFormatter(locale, { currency, style: "currency" }).format(value);
  }
  return numberFormatter(locale).format(value);
}

export interface FormatContext {
  locale: string;
  values: MessageValues;
  pound?: number;
}

function dateStyleOf(style: string | undefined): "short" | "medium" | "long" | "full" {
  if (style === "short" || style === "long" || style === "full") {
    return style;
  }
  return "medium";
}

export function formatNodes(nodes: readonly MessageNode[], context: FormatContext): string {
  const { locale, pound, values } = context;
  let out = "";
  for (const node of nodes) {
    if (node.kind === "text") {
      out += node.value;
    } else if (node.kind === "pound") {
      out += pound === undefined ? "#" : numberFormatter(locale).format(pound);
    } else if (node.kind === "argument") {
      const value = messageValue(values, node.name);
      out += value instanceof Date ? value.toISOString() : String(value);
    } else if (node.kind === "number") {
      out += formatNumberNode(locale, numberValue(values, node.name), node.style);
    } else if (node.kind === "date") {
      const value = messageValue(values, node.name);
      if (!(value instanceof Date) && typeof value !== "number") {
        throw new TypeError(`kamski i18n: argument ${JSON.stringify(node.name)} must be a Date`);
      }
      const style = dateStyleOf(node.style);
      out += dateFormatter(locale, node.time ? { timeStyle: style } : { dateStyle: style }).format(
        value,
      );
    } else {
      out += formatChoice(node, context);
    }
  }
  return out;
}

function formatChoice(
  node: Extract<MessageNode, { kind: "choice" }>,
  context: FormatContext,
): string {
  const { locale, values } = context;
  if (node.mode === "select") {
    const key = String(messageValue(values, node.name));
    const chosen = node.options.get(key) ?? node.other;
    return formatNodes(chosen, context);
  }
  const value = numberValue(values, node.name);
  const exact = node.options.get(`=${value}`);
  if (exact !== undefined) {
    return formatNodes(exact, { ...context, pound: value - node.offset });
  }
  const adjusted = value - node.offset;
  const category = pluralRules(locale, {
    type: node.mode === "plural" ? "cardinal" : "ordinal",
  }).select(adjusted);
  const chosen = node.options.get(category) ?? node.other;
  return formatNodes(chosen, { ...context, pound: adjusted });
}

export function formatIcuMessage(
  locale: string,
  source: string,
  values: MessageValues = {},
): string {
  return formatNodes(parseIcuMessage(source), { locale, values });
}
