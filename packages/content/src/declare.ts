import { fieldName, issueFor } from "@kamski-js/validation/internal";
import { makeSchema, type Schema } from "@kamski-js/validation";

export type CollectionType = "content" | "data";
export type CollectionRuntime = "build" | "server";

export interface SchemaLike {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    validate(value: unknown): unknown;
  };
}

export interface CollectionDefinition<S = SchemaLike, T extends CollectionType = CollectionType> {
  readonly type: T;
  readonly runtime: CollectionRuntime;
  readonly dir: string;
  readonly schema: S;
  readonly trust?: "author";
  readonly localized?: true;
  readonly draft?: string;
  readonly search?: readonly string[];
}

export type AnyCollectionDefinition = CollectionDefinition;
export type CollectionsDefinition = Record<string, AnyCollectionDefinition>;

interface CollectionDeclaration<S, T extends CollectionType> {
  readonly type: T;
  readonly runtime: CollectionRuntime;
  readonly dir: string;
  readonly schema: S;
  readonly localized?: boolean;
  readonly draft?: string;
  readonly search?: readonly string[];
}

export type CollectionDefinitionInput<S, T extends CollectionType> = CollectionDeclaration<S, T> &
  (T extends "content" ? { readonly trust: "author" } : { readonly trust?: never });

export interface ReferenceValue<C extends string = string> {
  readonly collection: C;
  readonly id: string;
}

const KNOWN_KEYS = ["type", "runtime", "dir", "schema", "trust", "localized", "draft", "search"];
const RESERVED_DIRS = new Set([".kamski", "node_modules", ".git"]);
const COLLECTION_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/u;
const DRIVE_PATH = /^[A-Za-z]:/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function shown(value: unknown): string {
  const text = JSON.stringify(value) as string | undefined;
  return text ?? String(value);
}

export function isSchemaLike(value: unknown): value is SchemaLike {
  if ((typeof value !== "object" || value === null) && typeof value !== "function") {
    return false;
  }
  const standard = (value as { "~standard"?: unknown })["~standard"];
  if (!isRecord(standard)) {
    return false;
  }
  return (
    standard.version === 1 &&
    typeof standard.vendor === "string" &&
    typeof standard.validate === "function"
  );
}

export function assertCollectionName(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new TypeError(
      `kamski content: ${label} must be a collection name (letters, digits, "_" and "-", starting with a letter): ${shown(value)}`,
    );
  }
  if (!COLLECTION_NAME.test(value)) {
    throw new Error(
      `kamski content: ${label} must be a collection name (letters, digits, "_" and "-", starting with a letter): ${shown(value)}`,
    );
  }
  return value;
}

export function normalizeCollectionDir(label: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(`kamski content: ${label} dir must be a non-empty string`);
  }
  if (value === "") {
    throw new Error(`kamski content: ${label} dir must be a non-empty string`);
  }
  if (value.startsWith("/") || value.includes("\\") || DRIVE_PATH.test(value)) {
    throw new Error(
      `kamski content: ${label} dir must be a relative path inside the project: ${shown(value)}`,
    );
  }
  const segments = value.split("/").filter((segment) => segment !== "" && segment !== ".");
  if (segments.includes("..")) {
    throw new Error(`kamski content: ${label} dir must not contain ".." segments: ${shown(value)}`);
  }
  if (segments.length === 0) {
    throw new Error(`kamski content: ${label} dir must not be empty: ${shown(value)}`);
  }
  for (const reserved of RESERVED_DIRS) {
    if (segments[0] === reserved) {
      throw new Error(
        `kamski content: ${label} dir must not be inside ${reserved}: ${shown(value)}`,
      );
    }
  }
  return segments.join("/");
}

function collectionType(label: string, value: unknown): CollectionType {
  if (value === "content" || value === "data") {
    return value;
  }
  const message = `kamski content: ${label} type must be "content" or "data": ${shown(value)}`;
  if (typeof value !== "string") {
    throw new TypeError(message);
  }
  throw new Error(message);
}

function trustValue(label: string, type: CollectionType, value: unknown): "author" | undefined {
  if (type === "data") {
    if (value !== undefined) {
      throw new Error(
        `kamski content: ${label} trust applies only to markdown content collections`,
      );
    }
    return undefined;
  }
  if (value === undefined) {
    return undefined;
  }
  if (value !== "author") {
    const message = `kamski content: ${label} trust must be "author": ${shown(value)}`;
    if (typeof value !== "string") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  return "author";
}

function runtimeValue(label: string, value: unknown): CollectionRuntime {
  if (value === undefined) {
    throw new TypeError(
      `kamski content: ${label} must declare runtime: "build" or "server": a "build" collection is embedded only while building, for static pages, feeds, the sitemap and OG images, and stays out of the server bundle; a "server" collection is embedded in the server bundle for request-time access`,
    );
  }
  if (value !== "build" && value !== "server") {
    const message = `kamski content: ${label} runtime must be "build" or "server": ${shown(value)}`;
    if (typeof value !== "string") {
      throw new TypeError(message);
    }
    throw new Error(message);
  }
  return value;
}

function localizedValue(label: string, value: unknown): true | undefined {
  if (value === undefined || value === false) {
    return undefined;
  }
  if (value !== true) {
    throw new TypeError(`kamski content: ${label} localized must be a boolean`);
  }
  return true;
}

function draftValue(label: string, value: unknown): string | undefined {
  if (value === undefined) {
    return undefined;
  }
  const message = `kamski content: ${label} draft must name the boolean field that marks a draft, as in draft: "draft"`;
  if (typeof value !== "string") {
    throw new TypeError(message);
  }
  if (value === "") {
    throw new Error(message);
  }
  return value;
}

function searchValue(label: string, value: unknown): readonly string[] | undefined {
  if (value === undefined) {
    return undefined;
  }
  const message = `kamski content: ${label} search must name the searchable fields, as in search: ["title", "body"]`;
  if (!Array.isArray(value)) {
    throw new TypeError(message);
  }
  if (value.length === 0) {
    throw new Error(message);
  }
  const fields: string[] = [];
  for (const field of value) {
    if (typeof field !== "string") {
      throw new TypeError(`kamski content: ${label} search fields must be non-empty strings`);
    }
    if (field === "") {
      throw new Error(`kamski content: ${label} search fields must be non-empty strings`);
    }
    if (fields.includes(field)) {
      throw new Error(`kamski content: ${label} search must not repeat a field: ${field}`);
    }
    fields.push(field);
  }
  return Object.freeze(fields);
}

export function assertCollectionDefinition(label: string, input: unknown): AnyCollectionDefinition {
  if (!isRecord(input)) {
    throw new TypeError(`kamski content: ${label} must be a collection definition object`);
  }
  for (const key of Object.keys(input)) {
    if (!KNOWN_KEYS.includes(key)) {
      throw new Error(
        `kamski content: ${label} has an unknown key ${shown(key)}: known keys are ${KNOWN_KEYS.join(", ")}`,
      );
    }
  }
  const type = collectionType(label, input.type);
  const trust = trustValue(label, type, input.trust);
  const dir = normalizeCollectionDir(label, input.dir);
  const { schema } = input;
  if (!isSchemaLike(schema)) {
    throw new TypeError(
      `kamski content: ${label} schema must be a v.* schema or a Standard Schema validator`,
    );
  }
  const localized = localizedValue(label, input.localized);
  const draft = draftValue(label, input.draft);
  const search = searchValue(label, input.search);
  if (type === "content" && trust === undefined) {
    throw new TypeError(
      `kamski content: ${label} must declare trust: "author": markdown content is author-trusted, and the declaration states that trust`,
    );
  }
  const runtime = runtimeValue(label, input.runtime);
  return Object.freeze({
    type,
    runtime,
    dir,
    schema,
    ...(trust === undefined ? {} : { trust }),
    ...(localized === undefined ? {} : { localized }),
    ...(draft === undefined ? {} : { draft }),
    ...(search === undefined ? {} : { search }),
  });
}

export function defineCollection<S, T extends CollectionType>(
  input: CollectionDefinitionInput<S, T>,
): CollectionDefinition<S, T> {
  return assertCollectionDefinition("collection", input) as CollectionDefinition<S, T>;
}

type DeclarationShape = CollectionDeclaration<unknown, CollectionType> & {
  readonly trust?: "author";
};

export type NormalizedCollections<T> = {
  readonly [K in keyof T]: T[K] extends { readonly schema: infer S; readonly type: infer U }
    ? CollectionDefinition<S, U extends CollectionType ? U : CollectionType>
    : AnyCollectionDefinition;
};

export function assertCollectionsDeclaration(input: unknown): CollectionsDefinition {
  if (!isRecord(input)) {
    throw new TypeError(
      "kamski content: kamski.content.ts must default-export defineCollections({ ... })",
    );
  }
  const collections: Record<string, AnyCollectionDefinition> = {};
  for (const [name, definition] of Object.entries(input)) {
    assertCollectionName(name, "collection name");
    collections[name] = assertCollectionDefinition(`collection ${shown(name)}`, definition);
  }
  return Object.freeze(collections);
}

export function defineCollections<T extends Record<string, DeclarationShape>>(
  input: T,
): NormalizedCollections<T> {
  return assertCollectionsDeclaration(input) as NormalizedCollections<T>;
}

export function assertCollectionsModule(module: unknown): CollectionsDefinition {
  if (!isRecord(module) || !("default" in module)) {
    throw new TypeError(
      "kamski content: kamski.content.ts must default-export defineCollections({ ... })",
    );
  }
  return assertCollectionsDeclaration(module.default);
}

export function reference<C extends string>(collection: C): Schema<ReferenceValue<C>, string> {
  assertCollectionName(collection, "reference target");
  return makeSchema<ReferenceValue<C>, string>(
    (value, path) => {
      if (typeof value !== "string" || value.trim() === "") {
        return {
          ok: false,
          issues: [issueFor(path, "not_a_reference", { collection, field: fieldName(path) })],
        };
      }
      return { ok: true, value: { collection, id: value } };
    },
    { kind: "reference", collection },
  );
}
