import { makeSchema, validationMessage, type Schema } from "@kamski-js/validation";
import { isRecord, normalizeRelativePath, unknownKeyOf } from "@kamski-js/core/internal";
import type { SearchResult } from "./search.ts";

export type CollectionType = "content" | "data";

export type CollectionRuntime = "build" | "server";

export interface CollectionDefinition<Type extends CollectionType = CollectionType, S = unknown> {
  readonly type: Type;
  readonly runtime: CollectionRuntime;
  readonly dir: string;
  readonly schema: S;
  readonly trust?: "author";
  readonly localized?: boolean;
  readonly draft?: string;
  readonly search?: readonly string[];
}

export type AnyCollectionDefinition = CollectionDefinition;

export type CollectionsDefinition = Record<string, AnyCollectionDefinition>;

export type SchemaOutput<S> = S extends {
  readonly "~standard": { readonly types?: { readonly output: infer Output } };
}
  ? Output
  : S extends Schema<infer T>
    ? T
    : never;

export interface Reference<Name extends string = string> {
  readonly collection: Name;
  readonly id: string;
}

export interface DataEntry<Name extends string, Data> {
  readonly id: string;
  readonly locale?: string;
  readonly collection: Name;
  readonly data: Data;
  readonly draft?: true;
}

export interface ContentEntry<Name extends string, Data> extends DataEntry<Name, Data> {
  readonly body: string;
  readonly html: string;
}

export type CollectionNameOf<Defs extends CollectionsDefinition> = keyof Defs & string;

export type CollectionEntry<
  Defs extends CollectionsDefinition,
  Name extends CollectionNameOf<Defs>,
> =
  Defs[Name] extends CollectionDefinition<infer Type, infer S>
    ? Type extends "content"
      ? ContentEntry<Name, SchemaOutput<S>>
      : DataEntry<Name, SchemaOutput<S>>
    : never;

export interface ContentAccess<Defs extends CollectionsDefinition> {
  getCollection<Name extends CollectionNameOf<Defs>>(
    name: Name,
    locale?: string,
  ): readonly CollectionEntry<Defs, Name>[];
  getEntry<Name extends CollectionNameOf<Defs>>(
    name: Name,
    id: string,
    locale?: string,
  ): CollectionEntry<Defs, Name> | undefined;
  resolveReference<Name extends CollectionNameOf<Defs>>(
    reference: Reference<Name>,
    locale?: string,
  ): CollectionEntry<Defs, Name>;
  searchCollection<Name extends CollectionNameOf<Defs>>(
    name: Name,
    query: string,
    locale?: string,
  ): readonly SearchResult<CollectionEntry<Defs, Name>>[];
}

const NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]*$/u;

export function assertCollectionName(name: string, where: string): void {
  if (typeof name !== "string") {
    throw new TypeError(
      `kamski content: ${where} must be a collection name (letters, digits, "_" and "-", starting with a letter): ${JSON.stringify(name)}`,
    );
  }
  if (!NAME_PATTERN.test(name)) {
    throw new Error(
      `kamski content: ${where} must be a collection name (letters, digits, "_" and "-", starting with a letter): ${JSON.stringify(name)}`,
    );
  }
}

export function normalizeCollectionDir(where: string, value: unknown): string {
  if (typeof value !== "string") {
    throw new TypeError(`kamski content: ${where} dir must be a non-empty string`);
  }
  if (value.length === 0) {
    throw new Error(`kamski content: ${where} dir must be a non-empty string`);
  }
  return normalizeRelativePath(`kamski content: ${where} dir`, value, {
    reservedFirstSegment: true,
  });
}

export function isSchemaLike(value: unknown): boolean {
  if (!isRecord(value) && typeof value !== "function") {
    return false;
  }
  const standard: unknown = Reflect.get(value, "~standard");
  return (
    isRecord(standard) &&
    standard.version === 1 &&
    typeof standard.vendor === "string" &&
    typeof standard.validate === "function"
  );
}

const DEFINITION_KEYS = new Set([
  "type",
  "runtime",
  "dir",
  "schema",
  "trust",
  "localized",
  "draft",
  "search",
]);

function assertSearchFields(where: string, search: unknown): void {
  if (search === undefined) {
    return;
  }
  if (!Array.isArray(search)) {
    throw new TypeError(
      `kamski content: ${where} search must name the searchable fields, as in search: ["title", "body"]`,
    );
  }
  if (search.length === 0) {
    throw new Error(
      `kamski content: ${where} search must name the searchable fields, as in search: ["title", "body"]`,
    );
  }
  const seen = new Set<string>();
  for (const field of search) {
    if (typeof field !== "string") {
      throw new TypeError(`kamski content: ${where} search fields must be non-empty strings`);
    }
    if (field === "") {
      throw new Error(`kamski content: ${where} search fields must be non-empty strings`);
    }
    if (seen.has(field)) {
      throw new Error(`kamski content: ${where} search must not repeat a field: ${field}`);
    }
    seen.add(field);
  }
}

function assertTrustDeclaration(where: string, type: string, trust: unknown): void {
  if (type === "content" && trust !== "author") {
    if (typeof trust !== "string") {
      throw new TypeError(
        `kamski content: ${where} must declare trust: "author": markdown content is author-trusted, and the declaration states that trust`,
      );
    }
    throw new Error(
      `kamski content: ${where} trust must be "author": markdown content is author-trusted, and the declaration states that trust`,
    );
  }
  if (type === "data" && trust !== undefined) {
    throw new Error(
      `kamski content: ${where} trust applies only to markdown content collections: remove trust from this data collection`,
    );
  }
}

function assertRuntimeDeclaration(where: string, runtime: unknown): CollectionRuntime {
  if (typeof runtime !== "string") {
    throw new TypeError(
      `kamski content: ${where} must declare runtime: "build" or "server": a "build" collection is embedded only while building, for static pages, feeds, the sitemap and OG images, and stays out of the server bundle; a "server" collection is embedded in the server bundle for request-time access`,
    );
  }
  if (runtime !== "build" && runtime !== "server") {
    throw new Error(
      `kamski content: ${where} runtime must be "build" or "server": ${JSON.stringify(runtime)}`,
    );
  }
  return runtime;
}

export function assertCollectionDefinition(where: string, value: unknown): AnyCollectionDefinition {
  if (!isRecord(value)) {
    throw new TypeError(`kamski content: ${where} must be a collection definition object`);
  }
  const key = unknownKeyOf(value, DEFINITION_KEYS);
  if (key !== undefined) {
    throw new Error(
      `kamski content: ${where} has an unknown key "${key}": known keys are ${[...DEFINITION_KEYS].join(", ")}`,
    );
  }
  if (typeof value.type !== "string") {
    throw new TypeError(
      `kamski content: ${where} type must be "content" or "data": ${JSON.stringify(value.type)}`,
    );
  }
  if (value.type !== "content" && value.type !== "data") {
    throw new Error(
      `kamski content: ${where} type must be "content" or "data": ${JSON.stringify(value.type)}`,
    );
  }
  const dir = normalizeCollectionDir(where, value.dir);
  if (!isSchemaLike(value.schema)) {
    throw new TypeError(
      `kamski content: ${where} schema must be a v.* schema or a Standard Schema validator`,
    );
  }
  if (value.localized !== undefined && typeof value.localized !== "boolean") {
    throw new TypeError(`kamski content: ${where} localized must be a boolean`);
  }
  if (value.draft !== undefined && typeof value.draft !== "string") {
    throw new TypeError(
      `kamski content: ${where} draft must name the boolean field that marks a draft, as in draft: "draft"`,
    );
  }
  if (value.draft === "") {
    throw new Error(
      `kamski content: ${where} draft must name the boolean field that marks a draft, as in draft: "draft"`,
    );
  }
  assertSearchFields(where, value.search);
  assertTrustDeclaration(where, value.type, value.trust);
  const runtime = assertRuntimeDeclaration(where, value.runtime);
  return {
    type: value.type,
    runtime,
    dir,
    schema: value.schema,
    ...(value.type === "content" ? { trust: "author" as const } : {}),
    ...(value.localized === true ? { localized: true } : {}),
    ...(typeof value.draft === "string" ? { draft: value.draft } : {}),
    ...(Array.isArray(value.search) ? { search: value.search as string[] } : {}),
  };
}

export function defineCollection<Type extends CollectionType, S>(
  definition: {
    type: Type;
    runtime: CollectionRuntime;
    dir: string;
    schema: S;
    localized?: boolean;
    draft?: string;
    search?: readonly string[];
  } & (Type extends "content" ? { trust: "author" } : { trust?: never }),
): CollectionDefinition<Type, S> {
  const checked = assertCollectionDefinition("collection", definition);
  return { ...checked, schema: definition.schema, type: definition.type };
}

export function assertCollectionsDeclaration(value: unknown): CollectionsDefinition {
  if (!isRecord(value)) {
    throw new TypeError(
      "kamski content: the content declaration file must default-export the result of defineCollections({ ... })",
    );
  }
  const out: CollectionsDefinition = {};
  for (const [name, definition] of Object.entries(value)) {
    assertCollectionName(name, "collection name");
    out[name] = assertCollectionDefinition(`collection "${name}"`, definition);
  }
  return out;
}

export function assertCollectionsModule(loaded: unknown): CollectionsDefinition {
  if (!isRecord(loaded)) {
    throw new TypeError(
      "kamski content: the content declaration file must default-export the result of defineCollections({ ... })",
    );
  }
  return assertCollectionsDeclaration(loaded.default);
}

export function defineCollections<Defs extends CollectionsDefinition>(definitions: Defs): Defs {
  return assertCollectionsDeclaration(definitions) as Defs;
}

export function reference<Name extends string>(collection: Name): Schema<Reference<Name>> {
  assertCollectionName(collection, "reference target");
  return makeSchema<Reference<Name>, string>(
    (value, path) => {
      if (typeof value !== "string" || value.length === 0) {
        const field = path.at(-1),
          params = { collection, field: field === undefined ? "value" : String(field) };
        return {
          ok: false,
          issues: [
            {
              path: [...path],
              code: "not_a_reference",
              message: validationMessage("not_a_reference", params),
              params,
            },
          ],
        };
      }
      return { ok: true, value: { collection, id: value } };
    },
    { kind: "reference", collection },
  );
}
