import type { Schema } from "@kamski-js/validation";
import { h, type ComponentType } from "preact";
import { renderToString } from "preact-render-to-string";
import { isRecord } from "../config-helpers.ts";

export interface DirectiveDefinition<Props> {
  component: ComponentType<Props & { childrenHtml: string }>;
  escape: "text";
  props: Schema<Props, Record<string, string>>;
}

type DirectiveDefinitions<D> = {
  [K in keyof D]: D[K] extends { props: Schema<infer Props> } ? DirectiveDefinition<Props> : never;
};

export interface DirectiveRegistry {
  readonly definitions: Readonly<Record<string, DirectiveDefinition<Record<string, unknown>>>>;
  readonly version: string;
}

const NAME = /^[a-z][a-z0-9-]*$/u;
const OPEN = /^ {0,3}(?<colons>:{3,})(?<name>[a-z][a-z0-9-]*)(?:\{(?<props>.*)\})?[ \t]*$/u;
const LEAF = /^ {0,3}::(?<name>[a-z][a-z0-9-]*)(?:\{(?<props>.*)\})?[ \t]*$/u;
const CLOSE = /^ {0,3}(?<colons>:{3,})[ \t]*$/u;
const FENCE = /^ {0,3}(?<fence>`{3,}|~{3,})/u;
const PROP =
  /^(?<key>[A-Za-z][A-Za-z0-9_-]*)(?:=(?:"(?<double>(?:\\.|[^"\\])*)"|'(?<single>(?:''|[^'])*)'|(?<bare>[^\s}]+)))?/u;

let registryCount = 0;

function shown(value: unknown): string {
  return JSON.stringify(value);
}

function assertEntry(name: string, value: unknown): DirectiveDefinition<Record<string, unknown>> {
  if (!NAME.test(name)) {
    throw new TypeError(
      `markdown directive name ${shown(name)} must be lowercase letters, digits and "-", starting with a letter`,
    );
  }
  if (name === "island") {
    throw new Error(
      'markdown directive "island" is not available: directives render static components, and islands are embedded from page components',
    );
  }
  if (!isRecord(value)) {
    throw new TypeError(`markdown directive "${name}" must declare { component, escape, props }`);
  }
  for (const key of Object.keys(value)) {
    if (key !== "component" && key !== "escape" && key !== "props") {
      throw new Error(
        `markdown directive "${name}" has an unknown field "${key}": known fields are component, escape, props`,
      );
    }
  }
  if (typeof value.component !== "function") {
    throw new TypeError(`markdown directive "${name}" must declare a component function`);
  }
  if (value.escape !== "text") {
    throw new TypeError(
      `markdown directive "${name}" must declare escape: "text": prop strings are text, never HTML, and the component renders them as text or attribute values`,
    );
  }
  const schema = value.props as Schema<Record<string, unknown>> | undefined;
  if (schema === undefined || typeof schema.run !== "function") {
    throw new TypeError(`markdown directive "${name}" must declare a props schema`);
  }
  if (schema.description?.kind !== "object") {
    throw new TypeError(
      `markdown directive "${name}" props must be a v.object schema naming every prop`,
    );
  }
  if (Object.hasOwn(schema.description.shape, "childrenHtml")) {
    throw new Error(
      `markdown directive "${name}" props must not declare "childrenHtml": the rendered children are passed under that name`,
    );
  }
  return value as unknown as DirectiveDefinition<Record<string, unknown>>;
}

export function defineDirectives<D extends Record<string, { props: Schema<unknown> }>>(
  definitions: D & DirectiveDefinitions<D>,
): DirectiveRegistry {
  const value: unknown = definitions;
  if (!isRecord(value)) {
    throw new TypeError("defineDirectives expects an object naming each directive");
  }
  const normalized: Record<string, DirectiveDefinition<Record<string, unknown>>> = {};
  for (const [name, entry] of Object.entries(value)) {
    normalized[name] = Object.freeze(assertEntry(name, entry));
  }
  registryCount += 1;
  const registry: DirectiveRegistry = Object.freeze({
    definitions: Object.freeze(normalized),
    version: `${registryCount}:${Object.keys(normalized).join(",")}`,
  });
  return registry;
}

export function assertDirectiveRegistry(value: unknown, label: string): DirectiveRegistry {
  if (
    !isRecord(value) ||
    !isRecord(value.definitions) ||
    typeof value.version !== "string" ||
    value.version === ""
  ) {
    throw new TypeError(`${label} must default-export defineDirectives({ ... })`);
  }
  for (const [name, entry] of Object.entries(value.definitions)) {
    assertEntry(name, entry);
  }
  return value as unknown as DirectiveRegistry;
}

interface DirectiveNode {
  children: Node[];
  leaf: boolean;
  line: number;
  name: string;
  propsRaw: string;
}

type Node = DirectiveNode | { text: string };

interface Frame {
  children: Node[];
  colons: number;
  line: number;
  name: string;
  propsRaw: string;
}

function fail(source: string, line: number, message: string): never {
  throw new Error(`markdown directive (${source} line ${line}): ${message}`);
}

interface ParseState {
  buffer: string[];
  fence: string | null;
  root: Node[];
  source: string;
  stack: Frame[];
}

function group(match: RegExpExecArray, name: string): string | undefined {
  return (match.groups as Record<string, string | undefined>)[name];
}

function targetOf(state: ParseState): Node[] {
  return state.stack.at(-1)?.children ?? state.root;
}

function flushBuffer(state: ParseState): void {
  if (state.buffer.length > 0) {
    targetOf(state).push({ text: state.buffer.join("\n") });
    state.buffer = [];
  }
}

function closeFrame(state: ParseState, match: RegExpExecArray, line: number): void {
  const frame = state.stack.at(-1);
  if (frame === undefined || frame.colons !== (group(match, "colons") as string).length) {
    fail(state.source, line, "closing ::: has no matching directive opening");
  }
  flushBuffer(state);
  state.stack.pop();
  targetOf(state).push({
    children: frame.children,
    leaf: false,
    line: frame.line,
    name: frame.name,
    propsRaw: frame.propsRaw,
  });
}

function openFrame(state: ParseState, match: RegExpExecArray, line: number): void {
  flushBuffer(state);
  state.stack.push({
    children: [],
    colons: (group(match, "colons") as string).length,
    line,
    name: group(match, "name") as string,
    propsRaw: group(match, "props") ?? "",
  });
}

function leafNode(state: ParseState, match: RegExpExecArray, line: number): void {
  flushBuffer(state);
  targetOf(state).push({
    children: [],
    leaf: true,
    line,
    name: group(match, "name") as string,
    propsRaw: group(match, "props") ?? "",
  });
}

function parseLine(state: ParseState, line: string, lineNumber: number): void {
  const fenceMatch = FENCE.exec(line);
  if (state.fence !== null) {
    state.buffer.push(line);
    if (fenceMatch !== null && (group(fenceMatch, "fence") as string).startsWith(state.fence)) {
      state.fence = null;
    }
    return;
  }
  if (fenceMatch !== null) {
    state.fence = (group(fenceMatch, "fence") as string).slice(0, 3);
    state.buffer.push(line);
    return;
  }
  const close = CLOSE.exec(line);
  if (close !== null) {
    closeFrame(state, close, lineNumber);
    return;
  }
  const open = OPEN.exec(line);
  if (open !== null) {
    openFrame(state, open, lineNumber);
    return;
  }
  const leaf = LEAF.exec(line);
  if (leaf === null) {
    state.buffer.push(line);
    return;
  }
  leafNode(state, leaf, lineNumber);
}

function parseNodes(body: string, source: string): Node[] {
  const state: ParseState = { buffer: [], fence: null, root: [], source, stack: [] };
  for (const [index, line] of body.split("\n").entries()) {
    parseLine(state, line, index + 1);
  }
  const unclosed = state.stack.at(-1);
  if (unclosed !== undefined) {
    fail(source, unclosed.line, `directive "${unclosed.name}" is not closed with :::`);
  }
  flushBuffer(state);
  return state.root;
}

function parseProps(raw: string, source: string, node: DirectiveNode): Record<string, string> {
  const props: Record<string, string> = {};
  let rest = raw.trim();
  while (rest !== "") {
    const match = PROP.exec(rest);
    if (match === null) {
      fail(source, node.line, `directive "${node.name}" props are malformed near ${shown(rest)}`);
    }
    const {
      bare,
      double: doubleQuoted,
      key,
      single,
    } = match.groups as Record<string, string | undefined> & { key: string };
    if (Object.hasOwn(props, key)) {
      fail(source, node.line, `directive "${node.name}" declares prop "${key}" twice`);
    }
    if (doubleQuoted === undefined) {
      props[key] = single?.replaceAll("''", "'") ?? bare ?? "true";
    } else {
      try {
        props[key] = JSON.parse(`"${doubleQuoted}"`) as string;
      } catch {
        fail(source, node.line, `directive "${node.name}" prop "${key}" has an invalid escape`);
      }
    }
    rest = rest.slice(match[0].length).trim();
  }
  return props;
}

interface RenderContext {
  registry: DirectiveRegistry | undefined;
  renderChunk(markdown: string): string;
  source: string;
}

function renderNode(node: DirectiveNode, context: RenderContext): string {
  const { registry, source } = context;
  if (node.name === "island") {
    fail(
      source,
      node.line,
      '"island" is not a directive: directives render static components, and islands are embedded from page components',
    );
  }
  const definition = registry?.definitions[node.name];
  if (definition === undefined) {
    const declared =
      registry === undefined || Object.keys(registry.definitions).length === 0
        ? "none"
        : Object.keys(registry.definitions).join(", ");
    fail(
      source,
      node.line,
      `unknown directive "${node.name}" (declared directives: ${declared}): declare it in kamski.markdown.ts`,
    );
  }
  const raw = parseProps(node.propsRaw, source, node);
  const { shape } = definition.props.description as { shape: Record<string, unknown> };
  for (const key of Object.keys(raw)) {
    if (!Object.hasOwn(shape, key)) {
      fail(
        source,
        node.line,
        `directive "${node.name}" has no prop "${key}": declared props are ${Object.keys(shape).join(", ") || "none"}`,
      );
    }
  }
  const result = definition.props.run(raw);
  if (!result.ok) {
    const issues = result.issues.map((issue) => issue.message).join("; ");
    fail(
      source,
      node.line,
      `directive "${node.name}" props do not match the declaration: ${issues}`,
    );
  }
  const childrenHtml = node.leaf ? "" : renderNodes(node.children, context);
  return renderToString(h(definition.component, { ...result.value, childrenHtml }));
}

function renderNodes(nodes: readonly Node[], context: RenderContext): string {
  return nodes
    .map((node) => ("text" in node ? context.renderChunk(node.text) : renderNode(node, context)))
    .join("");
}

export function renderDirectives(body: string, context: RenderContext): string {
  return renderNodes(parseNodes(body, context.source), context);
}
