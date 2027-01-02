import type { IcuChoice, IcuChoices, IcuNode, IcuNumberStyle } from "./icu.ts";

const NAME_START = /[A-Za-z_$]/u;
const NAME_PART = /[A-Za-z0-9_$]/u;
const PLURAL_SELECTORS = new Set(["zero", "one", "two", "few", "many", "other"]);
const SELECT_SELECTOR = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u;
const EXACT_SELECTOR = /^=-?\d+(?:\.\d+)?$/u;
const CURRENCY_STYLE = /^currency\/(?<currency>[A-Za-z]{3})$/u;
const DATE_TIME_STYLES = ["short", "medium", "long", "full"] as const;

interface Parser {
  readonly source: string;
  index: number;
}

function fail(parser: Parser, reason: string): Error {
  return new Error(`invalid message at character ${parser.index}: ${reason}`);
}

function peek(parser: Parser): string {
  return parser.source.charAt(parser.index);
}

function skipWhitespace(parser: Parser): void {
  while (/\s/u.test(peek(parser))) {
    parser.index += 1;
  }
}

function readWhile(parser: Parser, pattern: RegExp): string {
  const start = parser.index;
  while (parser.index < parser.source.length && pattern.test(peek(parser))) {
    parser.index += 1;
  }
  return parser.source.slice(start, parser.index);
}

function readQuoted(parser: Parser, text: string): string {
  parser.index += 1;
  let result = text;
  while (parser.index < parser.source.length) {
    const char = peek(parser);
    if (char === "'") {
      if (parser.source.charAt(parser.index + 1) === "'") {
        result += "'";
        parser.index += 2;
      } else {
        parser.index += 1;
        return result;
      }
    } else {
      result += char;
      parser.index += 1;
    }
  }
  return result;
}

function parseText(
  parser: Parser,
  nodes: IcuNode[],
  options: { inPlural: boolean; stopAtBrace: boolean },
): boolean {
  const { inPlural, stopAtBrace } = options;
  let text = "";
  const flush = (): void => {
    if (text !== "") {
      nodes.push({ kind: "text", value: text });
      text = "";
    }
  };
  while (parser.index < parser.source.length) {
    const char = peek(parser);
    if (char === "{") {
      flush();
      return true;
    }
    if (char === "}") {
      if (!stopAtBrace) {
        throw fail(parser, "unmatched }");
      }
      flush();
      return false;
    }
    if (char === "#" && inPlural) {
      flush();
      nodes.push({ kind: "pound" });
      parser.index += 1;
    } else if (char === "'") {
      const next = parser.source.charAt(parser.index + 1);
      if (next === "'") {
        text += "'";
        parser.index += 2;
      } else if (next === "{" || next === "}" || next === "#" || next === "|") {
        text = readQuoted(parser, text);
      } else {
        text += "'";
        parser.index += 1;
      }
    } else {
      text += char;
      parser.index += 1;
    }
  }
  flush();
  return false;
}

function parseName(parser: Parser): string {
  skipWhitespace(parser);
  if (!NAME_START.test(peek(parser))) {
    throw fail(parser, "invalid argument name");
  }
  return readWhile(parser, NAME_PART);
}

function parseStyleText(parser: Parser): string {
  const start = parser.index;
  while (parser.index < parser.source.length && peek(parser) !== "}") {
    parser.index += 1;
  }
  if (parser.index >= parser.source.length) {
    throw fail(parser, "unclosed argument");
  }
  const style = parser.source.slice(start, parser.index).trim();
  parser.index += 1;
  if (style === "") {
    throw fail(parser, "empty style");
  }
  return style;
}

function numberStyle(parser: Parser, style: string): IcuNumberStyle {
  const skeleton = style.startsWith("::") ? style.slice(2) : style;
  if (skeleton === "integer" || skeleton === "percent") {
    return { kind: skeleton };
  }
  const currency = CURRENCY_STYLE.exec(skeleton)?.groups?.currency;
  if (currency !== undefined) {
    return { currency: currency.toUpperCase(), kind: "currency" };
  }
  throw fail(
    parser,
    'number style must be "integer", "percent", "currency/XXX", or a "::" skeleton of one of those',
  );
}

function dateTimeStyle(parser: Parser, style: string): "short" | "medium" | "long" | "full" {
  const found = DATE_TIME_STYLES.find((entry) => entry === style);
  if (found === undefined) {
    throw fail(parser, 'date/time style must be "short", "medium", "long", or "full"');
  }
  return found;
}

function readSelector(parser: Parser): string {
  const start = parser.index;
  while (
    parser.index < parser.source.length &&
    !/\s/u.test(peek(parser)) &&
    peek(parser) !== "{" &&
    peek(parser) !== "}"
  ) {
    parser.index += 1;
  }
  return parser.source.slice(start, parser.index);
}

function validateSelector(parser: Parser, kind: string, selector: string): void {
  if (kind === "select") {
    if (!SELECT_SELECTOR.test(selector)) {
      throw fail(parser, `invalid select option ${JSON.stringify(selector)}`);
    }
    return;
  }
  if (!PLURAL_SELECTORS.has(selector) && !EXACT_SELECTOR.test(selector)) {
    throw fail(parser, `invalid plural option ${JSON.stringify(selector)}`);
  }
}

function parseChoiceMessage(parser: Parser, inPlural: boolean): IcuNode[] {
  parser.index += 1;
  const nodes = parseNodes(parser, { inPlural, stopAtBrace: true });
  if (parser.index >= parser.source.length) {
    throw fail(parser, "unclosed {");
  }
  parser.index += 1;
  return nodes;
}

function parseChoices(
  parser: Parser,
  args: { inPlural: boolean; kind: "plural" | "selectordinal" | "select"; name: string },
): { offset: number; options: IcuChoices } {
  const { inPlural, kind, name } = args;
  let offset = 0;
  let offsetSeen = false;
  const options: IcuChoice[] = [];
  const seen = new Set<string>();
  for (;;) {
    skipWhitespace(parser);
    if (parser.index >= parser.source.length) {
      throw fail(parser, `unclosed ${kind} argument ${JSON.stringify(name)}`);
    }
    if (peek(parser) === "}") {
      parser.index += 1;
      break;
    }
    const selector = readSelector(parser);
    skipWhitespace(parser);
    if (kind !== "select" && selector.startsWith("offset:")) {
      const value = selector.slice("offset:".length);
      if (!/^\d+$/u.test(value) || offsetSeen || options.length > 0) {
        throw fail(parser, `invalid plural offset ${JSON.stringify(selector)}`);
      }
      offsetSeen = true;
      offset = Number(value);
    } else {
      if (peek(parser) !== "{") {
        throw fail(parser, `option ${JSON.stringify(selector)} of ${name} must start with {`);
      }
      validateSelector(parser, kind, selector);
      const seenKey = selector.startsWith("=") ? `=${Number(selector.slice(1))}` : selector;
      if (seen.has(seenKey)) {
        throw fail(
          parser,
          `duplicate option ${JSON.stringify(selector)} in ${kind} argument ${name}`,
        );
      }
      seen.add(seenKey);
      options.push({
        message: parseChoiceMessage(parser, kind === "select" ? inPlural : true),
        selector,
      });
    }
  }
  if (options.length === 0) {
    throw fail(parser, `${kind} argument ${JSON.stringify(name)} must declare options`);
  }
  const other = options.find((option) => option.selector === "other");
  if (other === undefined) {
    throw fail(parser, `${kind} argument ${JSON.stringify(name)} must declare an other option`);
  }
  return { offset, options: { all: options, other } };
}

function parseArgument(parser: Parser, inPlural: boolean): IcuNode {
  parser.index += 1;
  const name = parseName(parser);
  skipWhitespace(parser);
  if (parser.index >= parser.source.length) {
    throw fail(parser, "expected , or } after argument name");
  }
  const char = peek(parser);
  if (char === "}") {
    parser.index += 1;
    return { kind: "argument", name };
  }
  if (char !== ",") {
    throw fail(parser, "invalid argument name");
  }
  parser.index += 1;
  skipWhitespace(parser);
  const type = readWhile(parser, /[A-Za-z]/u);
  skipWhitespace(parser);
  if (type === "number" || type === "date" || type === "time") {
    if (peek(parser) === "}") {
      parser.index += 1;
      return type === "number"
        ? { kind: "number", name, style: { kind: "decimal" } }
        : { kind: type, name, style: "medium" };
    }
    if (peek(parser) !== ",") {
      throw fail(parser, "expected , or } after argument type");
    }
    parser.index += 1;
    const style = parseStyleText(parser);
    return type === "number"
      ? { kind: "number", name, style: numberStyle(parser, style) }
      : { kind: type, name, style: dateTimeStyle(parser, style) };
  }
  if (type === "plural" || type === "selectordinal" || type === "select") {
    if (peek(parser) === "}") {
      throw fail(parser, `${type} argument ${JSON.stringify(name)} must declare options`);
    }
    if (peek(parser) !== ",") {
      throw fail(parser, "expected , or } after argument type");
    }
    parser.index += 1;
    const { offset, options } = parseChoices(parser, { inPlural, kind: type, name });
    return type === "select"
      ? { kind: "select", name, options }
      : { kind: type, name, offset, options };
  }
  throw fail(parser, `unknown argument type ${JSON.stringify(type)}`);
}

function parseNodes(
  parser: Parser,
  options: { inPlural: boolean; stopAtBrace: boolean },
): IcuNode[] {
  const nodes: IcuNode[] = [];
  while (parseText(parser, nodes, options)) {
    nodes.push(parseArgument(parser, options.inPlural));
  }
  return nodes;
}

export function parseIcuMessage(source: string): IcuNode[] {
  return parseNodes({ index: 0, source }, { inPlural: false, stopAtBrace: false });
}
