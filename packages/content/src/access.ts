import type {
  CollectionEntry,
  CollectionNameOf,
  CollectionsDefinition,
  ContentAccess,
  Reference,
} from "./declare.ts";
import { isRecord, unknownKeyOf } from "@kamski-js/core/internal";
import { searchEntries, type SearchResult } from "./search.ts";

interface RuntimeEntry {
  readonly id: string;
  readonly locale?: string;
  readonly collection: string;
  readonly data: Record<string, unknown>;
  readonly draft?: true;
  readonly body?: string;
  readonly html?: string;
}

function deepFreeze(value: unknown): void {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      deepFreeze(record[key]);
    }
    Object.freeze(value);
  }
}

const ENTRY_KEYS = new Set(["id", "locale", "collection", "data", "draft", "body"]);

function assertEntryKeys(collection: string, value: Record<string, unknown>): void {
  const key = unknownKeyOf(value, ENTRY_KEYS);
  if (key !== undefined) {
    throw new Error(
      `kamski content: entry of collection "${collection}" has an unknown key "${key}": known keys are ${[...ENTRY_KEYS].join(", ")}`,
    );
  }
}

function assertEntry(
  collection: string,
  value: unknown,
  renderHtml: ((body: string) => string) | undefined,
): RuntimeEntry {
  if (!isRecord(value)) {
    throw new TypeError(`kamski content: entry of collection "${collection}" must be an object`);
  }
  assertEntryKeys(collection, value);
  const { id, locale, data, body } = value;
  if (typeof id !== "string") {
    throw new TypeError(
      `kamski content: entry of collection "${collection}" must have a string id`,
    );
  }
  if (id.length === 0) {
    throw new Error(`kamski content: entry of collection "${collection}" must have a string id`);
  }
  if (value.collection !== collection) {
    throw new Error(
      `kamski content: entry "${id}" declares collection ${JSON.stringify(value.collection)} inside collection "${collection}"`,
    );
  }
  if (!isRecord(data)) {
    throw new TypeError(
      `kamski content: entry "${id}" of collection "${collection}" must have a data object`,
    );
  }
  if (body !== undefined && typeof body !== "string") {
    throw new TypeError(
      `kamski content: entry "${id}" of collection "${collection}" must carry a body string`,
    );
  }
  if (locale !== undefined && typeof locale !== "string") {
    throw new TypeError(
      `kamski content: entry "${id}" of collection "${collection}" must have a string locale`,
    );
  }
  if (locale?.length === 0) {
    throw new Error(
      `kamski content: entry "${id}" of collection "${collection}" must have a string locale`,
    );
  }
  if (value.draft !== undefined && value.draft !== true) {
    throw new Error(
      `kamski content: entry "${id}" of collection "${collection}" draft must be true when present`,
    );
  }
  deepFreeze(data);
  const base = {
    id,
    collection,
    data,
    ...(locale === undefined ? {} : { locale }),
    ...(value.draft === true ? { draft: true as const } : {}),
  };
  if (typeof body !== "string") {
    return Object.freeze(base);
  }
  let cachedHtml: string | null = null;
  return Object.freeze({
    ...base,
    body,
    get html(): string {
      if (cachedHtml === null) {
        if (renderHtml === undefined) {
          throw new Error(
            `kamski content: entry "${id}" of collection "${collection}" carries a markdown body, but no html renderer was provided: the generated #kamski/content module provides one`,
          );
        }
        cachedHtml = renderHtml(body);
      }
      return cachedHtml;
    },
  });
}

function indexEntries(
  name: string,
  entries: readonly RuntimeEntry[],
): { first: Map<string, RuntimeEntry>; index: Map<string, RuntimeEntry> } {
  const index = new Map<string, RuntimeEntry>();
  const first = new Map<string, RuntimeEntry>();
  for (const entry of entries) {
    if (!first.has(entry.id)) {
      first.set(entry.id, entry);
    }
    const key = `${entry.locale ?? ""}\0${entry.id}`;
    if (index.has(key)) {
      throw new Error(
        `kamski content: collection "${name}" has a duplicate entry id ${JSON.stringify(entry.id)}${entry.locale === undefined ? "" : ` for locale ${entry.locale}`}: entry ids are unique within a collection, so rename one entry`,
      );
    }
    index.set(key, entry);
  }
  return { first, index };
}

function typedEntries<Defs extends CollectionsDefinition, Name extends CollectionNameOf<Defs>>(
  entries: readonly RuntimeEntry[],
): readonly CollectionEntry<Defs, Name>[] {
  return entries as readonly CollectionEntry<Defs, Name>[];
}

function typedSearch<Defs extends CollectionsDefinition, Name extends CollectionNameOf<Defs>>(
  results: readonly SearchResult<RuntimeEntry>[],
): readonly SearchResult<CollectionEntry<Defs, Name>>[] {
  return results as unknown as readonly SearchResult<CollectionEntry<Defs, Name>>[];
}

function typedEntry<Defs extends CollectionsDefinition, Name extends CollectionNameOf<Defs>>(
  entry: RuntimeEntry | undefined,
): CollectionEntry<Defs, Name> | undefined {
  return entry as CollectionEntry<Defs, Name> | undefined;
}

interface ParsedCollections {
  byId: Map<string, ReturnType<typeof indexEntries>>;
  collections: Map<string, readonly RuntimeEntry[]>;
  localizedNames: Set<string>;
}

function parseCollections(
  data: unknown,
  renderHtml: ((body: string) => string) | undefined,
): ParsedCollections {
  if (!isRecord(data)) {
    throw new TypeError("kamski content: generated content data must be an object");
  }
  const collections = new Map<string, readonly RuntimeEntry[]>(),
    localizedNames = new Set<string>(),
    byId = new Map<string, ReturnType<typeof indexEntries>>();
  for (const name of Object.keys(data)) {
    const value: unknown = data[name];
    if (!Array.isArray(value)) {
      throw new TypeError(`kamski content: collection "${name}" data must be an array of entries`);
    }
    const entries = value.map((entry) => assertEntry(name, entry, renderHtml));
    collections.set(name, Object.freeze(entries));
    if (entries.some((entry) => entry.locale !== undefined)) {
      localizedNames.add(name);
    }
    byId.set(name, indexEntries(name, entries));
  }
  return { byId, collections, localizedNames };
}

export interface ContentAccessOptions {
  buildOnly?: readonly string[];
  renderHtml?: ((body: string) => string) | undefined;
  locales?: readonly string[];
  defaultLocale?: string;
  missingContent?: "notFound" | "fallback";
  searchFields?: Readonly<Record<string, readonly string[]>>;
}

export function createContentAccess<Defs extends CollectionsDefinition>(
  data: unknown,
  options?: ContentAccessOptions,
): ContentAccess<Defs> {
  const { byId, collections, localizedNames } = parseCollections(data, options?.renderHtml),
    localizedCollections = new Map<string, readonly RuntimeEntry[]>();
  const buildOnly = new Set(options?.buildOnly);
  const unknownCollection = (name: string): Error => {
    if (buildOnly.has(name)) {
      return new Error(
        `kamski content: collection "${name}" declares runtime: "build", so its entries exist only while building and are not in the server bundle: read it from static pages, feeds or other build-time code, or declare runtime: "server" to embed it for request-time access`,
      );
    }
    const knownNames = [...collections.keys()].join(", ");
    return new Error(
      `kamski content: unknown collection ${JSON.stringify(name)} (declared collections: ${knownNames === "" ? "none" : knownNames})`,
    );
  };
  const entriesOf = (name: string): readonly RuntimeEntry[] => {
    const entries = collections.get(name);
    if (entries === undefined) {
      throw unknownCollection(name);
    }
    return entries;
  };
  const effectiveLocale = (locale: string | undefined): string | undefined => {
    if (
      locale !== undefined &&
      options?.locales !== undefined &&
      !options.locales.includes(locale)
    ) {
      throw new Error(
        `kamski content: unknown locale ${JSON.stringify(locale)} (declared locales: ${options.locales.join(", ")})`,
      );
    }
    return locale ?? options?.defaultLocale;
  };
  const findEntry = (
    name: string,
    id: string,
    locale: string | undefined,
  ): RuntimeEntry | undefined => {
    const maps = byId.get(name);
    if (maps === undefined) {
      throw unknownCollection(name);
    }
    const { first, index } = maps;
    const wanted = effectiveLocale(locale);
    if (wanted === undefined) {
      return index.get(`\0${id}`) ?? first.get(id);
    }
    const exact = index.get(`${wanted}\0${id}`) ?? index.get(`\0${id}`);
    if (exact !== undefined) {
      return exact;
    }
    if (options?.missingContent === "fallback" && options.defaultLocale !== undefined) {
      return index.get(`${options.defaultLocale}\0${id}`);
    }
    return undefined;
  };
  return {
    getCollection<Name extends CollectionNameOf<Defs>>(
      name: Name,
      locale?: string,
    ): readonly CollectionEntry<Defs, Name>[] {
      const entries = entriesOf(name);
      const wanted = effectiveLocale(locale);
      if (wanted === undefined || !localizedNames.has(name)) {
        return typedEntries<Defs, Name>(entries);
      }
      const cacheKey = `${name}\0${wanted}`;
      const cached = localizedCollections.get(cacheKey);
      if (cached !== undefined) {
        return typedEntries<Defs, Name>(cached);
      }
      const selected = entries.filter((entry) => entry.locale === wanted);
      let result: readonly RuntimeEntry[] = Object.freeze(selected);
      if (options?.missingContent === "fallback" && wanted !== options.defaultLocale) {
        const present = new Set(selected.map((entry) => entry.id));
        result = Object.freeze(
          [
            ...selected,
            ...entries.filter(
              (entry) => entry.locale === options.defaultLocale && !present.has(entry.id),
            ),
          ].toSorted((a, b) => (a.id < b.id ? -1 : 1)),
        );
      }
      localizedCollections.set(cacheKey, result);
      return typedEntries<Defs, Name>(result);
    },
    getEntry<Name extends CollectionNameOf<Defs>>(
      name: Name,
      id: string,
      locale?: string,
    ): CollectionEntry<Defs, Name> | undefined {
      return typedEntry<Defs, Name>(findEntry(name, id, locale));
    },
    searchCollection<Name extends CollectionNameOf<Defs>>(
      name: Name,
      query: string,
      locale?: string,
    ): readonly SearchResult<CollectionEntry<Defs, Name>>[] {
      const entries = entriesOf(name);
      const fields = options?.searchFields?.[name];
      if (fields === undefined) {
        throw new Error(
          `kamski content: collection "${name}" declares no search fields: declare search: ["title", "body"] in its collection definition to search it`,
        );
      }
      const wanted = effectiveLocale(locale),
        pool =
          wanted === undefined || !localizedNames.has(name)
            ? entries
            : entries.filter((entry) => entry.locale === wanted);
      return typedSearch<Defs, Name>(searchEntries(pool, query, fields));
    },
    resolveReference<Name extends CollectionNameOf<Defs>>(
      reference: Reference<Name>,
      locale?: string,
    ): CollectionEntry<Defs, Name> {
      if (
        !isRecord(reference) ||
        typeof reference.collection !== "string" ||
        typeof reference.id !== "string"
      ) {
        throw new TypeError(
          "kamski content: resolveReference expects a reference value produced by reference(...) fields",
        );
      }
      const entry = findEntry(reference.collection, reference.id, locale);
      if (entry === undefined) {
        throw new Error(
          `kamski content: reference to collection "${reference.collection}" id ${JSON.stringify(reference.id)} has no entry`,
        );
      }
      return typedEntry<Defs, Name>(entry) as CollectionEntry<Defs, Name>;
    },
  };
}
