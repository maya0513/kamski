import type { Infer } from "@kamski-js/validation";
import type { CollectionsDefinition, ReferenceValue } from "./declare.ts";
import { searchEntries, type SearchResult } from "./search.ts";

export type CollectionNameOf<C> = Extract<keyof C, string>;

type EntryData<C, Name extends CollectionNameOf<C>> = C[Name] extends {
  readonly schema: infer S;
}
  ? Infer<S>
  : Record<string, unknown>;

interface EntryBase<C, Name extends CollectionNameOf<C>> {
  readonly id: string;
  readonly locale?: string;
  readonly collection: Name;
  readonly data: EntryData<C, Name>;
  readonly draft?: true;
}

export type CollectionEntry<C, Name extends CollectionNameOf<C>> = EntryBase<C, Name> &
  (C[Name] extends { readonly type: "content" }
    ? { readonly body: string; readonly html: string }
    : { readonly body?: string; readonly html?: string });

export interface ContentAccessOptions {
  renderHtml?(body: string): string;
  readonly defaultLocale?: string;
  readonly locales?: readonly string[];
  readonly missingContent?: "notFound" | "fallback";
  readonly buildOnly?: readonly string[];
  readonly searchFields?: Readonly<Record<string, readonly string[]>>;
}

export interface ContentAccess<C> {
  getCollection<Name extends CollectionNameOf<C>>(
    name: Name,
    locale?: string,
  ): readonly CollectionEntry<C, Name>[];
  getEntry<Name extends CollectionNameOf<C>>(
    name: Name,
    id: string,
    locale?: string,
  ): CollectionEntry<C, Name> | undefined;
  resolveReference<Name extends CollectionNameOf<C>>(
    reference: ReferenceValue<Name>,
    locale?: string,
  ): CollectionEntry<C, Name>;
  searchCollection<Name extends CollectionNameOf<C>>(
    name: Name,
    query: string,
    locale?: string,
  ): SearchResult<CollectionEntry<C, Name>>[];
}

interface StoredEntry {
  readonly id: string;
  readonly locale?: string;
  readonly collection: string;
  readonly data: Record<string, unknown>;
  readonly draft?: true;
  readonly body?: string;
  readonly html?: string;
}

interface AccessState {
  readonly collections: Map<string, StoredEntry[]>;
  readonly known: string[];
  readonly buildOnly: ReadonlySet<string>;
  readonly options: ContentAccessOptions;
  readonly cache: Map<string, readonly StoredEntry[]>;
}

const ENTRY_KEYS = ["id", "locale", "collection", "data", "draft", "body"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function shown(value: unknown): string {
  const text = JSON.stringify(value) as string | undefined;
  return text ?? String(value);
}

function snapshotValue(value: unknown, seen: WeakMap<object, unknown>): unknown {
  if (Array.isArray(value)) {
    const existing = seen.get(value);
    if (existing !== undefined) {
      return existing;
    }
    const copy: unknown[] = [];
    seen.set(value, copy);
    for (const item of value) {
      copy.push(snapshotValue(item, seen));
    }
    return Object.freeze(copy);
  }
  if (isRecord(value)) {
    const prototype: unknown = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      return value;
    }
    const existing = seen.get(value);
    if (existing !== undefined) {
      return existing;
    }
    const copy: Record<string, unknown> = {};
    seen.set(value, copy);
    for (const [key, item] of Object.entries(value)) {
      Object.defineProperty(copy, key, {
        configurable: true,
        enumerable: true,
        value: snapshotValue(item, seen),
        writable: true,
      });
    }
    return Object.freeze(copy);
  }
  return value;
}

function storedEntry(
  collection: string,
  input: unknown,
  options: ContentAccessOptions,
): StoredEntry {
  if (!isRecord(input)) {
    throw new TypeError(
      `kamski content: entry of collection ${shown(collection)} must be an object`,
    );
  }
  for (const key of Object.keys(input)) {
    if (!ENTRY_KEYS.includes(key)) {
      throw new Error(
        `kamski content: entry of collection ${shown(collection)} has an unknown key ${shown(key)}: known keys are ${ENTRY_KEYS.join(", ")}`,
      );
    }
  }
  const { id } = input;
  if (typeof id !== "string") {
    throw new TypeError(
      `kamski content: entry of collection ${shown(collection)} must have a string id`,
    );
  }
  if (id === "") {
    throw new Error(
      `kamski content: entry of collection ${shown(collection)} must have a string id`,
    );
  }
  const { locale } = input;
  if (locale !== undefined && (typeof locale !== "string" || locale === "")) {
    throw new TypeError(
      `kamski content: entry ${shown(id)} of collection ${shown(collection)} must have a string locale`,
    );
  }
  if (input.collection !== collection) {
    throw new Error(
      `kamski content: entry ${shown(id)} declares collection ${shown(input.collection)} inside collection ${shown(collection)}`,
    );
  }
  const { data } = input;
  if (!isRecord(data)) {
    throw new TypeError(
      `kamski content: entry ${shown(id)} of collection ${shown(collection)} must have a data object`,
    );
  }
  const { draft } = input;
  if (draft !== undefined && draft !== true) {
    throw new Error(
      `kamski content: entry ${shown(id)} of collection ${shown(collection)} draft must be true when present`,
    );
  }
  const { body } = input;
  if (body !== undefined && typeof body !== "string") {
    throw new TypeError(
      `kamski content: entry ${shown(id)} of collection ${shown(collection)} must carry a body string`,
    );
  }
  const entry: Record<string, unknown> = {
    id,
    ...(locale === undefined ? {} : { locale }),
    collection,
    data: snapshotValue(data, new WeakMap()),
    ...(draft === undefined ? {} : { draft }),
    ...(body === undefined ? {} : { body }),
  };
  if (body !== undefined) {
    const cache: { html?: string } = {};
    Object.defineProperty(entry, "html", {
      enumerable: true,
      get(): string {
        if (cache.html === undefined) {
          if (options.renderHtml === undefined) {
            throw new Error(
              "kamski content: no html renderer was provided for this content access, so entry html cannot be derived from the body",
            );
          }
          cache.html = options.renderHtml(body);
        }
        return cache.html;
      },
    });
  }
  return Object.freeze(entry) as unknown as StoredEntry;
}

function parseCollections(
  data: unknown,
  options: ContentAccessOptions,
): Map<string, StoredEntry[]> {
  if (!isRecord(data)) {
    throw new TypeError("kamski content: generated content data must be an object");
  }
  const collections = new Map<string, StoredEntry[]>();
  for (const [name, value] of Object.entries(data)) {
    if (!Array.isArray(value)) {
      throw new TypeError(`kamski content: collection ${shown(name)} must be an array of entries`);
    }
    const entries: StoredEntry[] = [];
    const seen = new Set<string>();
    for (const input of value) {
      const entry = storedEntry(name, input, options);
      const key = `${entry.id}\0${entry.locale ?? ""}`;
      if (seen.has(key)) {
        throw new Error(
          entry.locale === undefined
            ? `kamski content: collection ${shown(name)} has a duplicate entry id ${shown(entry.id)}: entry ids are unique within a collection, so rename one entry`
            : `kamski content: collection ${shown(name)} has a duplicate entry id ${shown(entry.id)} for locale ${entry.locale}: entry ids are unique within a collection, so rename one entry`,
        );
      }
      seen.add(key);
      entries.push(entry);
    }
    collections.set(name, entries);
  }
  return collections;
}

function entriesFor(state: AccessState, name: string): StoredEntry[] {
  const entries = state.collections.get(name);
  if (entries !== undefined) {
    return entries;
  }
  if (state.buildOnly.has(name)) {
    throw new Error(
      `kamski content: collection ${shown(name)} declares runtime: "build", so its entries exist only while building and are not in the server bundle: read it from static pages, feeds or other build-time code, or declare runtime: "server" to embed it for request-time access`,
    );
  }
  const declared = state.known.length === 0 ? "none" : state.known.join(", ");
  throw new Error(
    `kamski content: unknown collection ${shown(name)} (declared collections: ${declared})`,
  );
}

function assertLocale(state: AccessState, locale: string | undefined): void {
  if (locale === undefined) {
    return;
  }
  const declared = state.options.locales ?? [];
  if (!declared.includes(locale)) {
    const listed = declared.length === 0 ? "none" : declared.join(", ");
    throw new Error(
      `kamski content: unknown locale ${shown(locale)} (declared locales: ${listed})`,
    );
  }
}

function selectEntries(
  state: AccessState,
  entries: readonly StoredEntry[],
  locale: string | undefined,
): readonly StoredEntry[] {
  const wanted = locale ?? state.options.defaultLocale;
  if (wanted === undefined) {
    return entries;
  }
  const fallback = state.options.missingContent === "fallback";
  const chosen = new Map<string, { entry: StoredEntry; priority: number; order: number }>();
  for (const [order, entry] of entries.entries()) {
    let priority = 0;
    if (entry.locale === wanted) {
      priority = 3;
    } else if (entry.locale === undefined) {
      priority = 2;
    } else if (fallback && entry.locale === state.options.defaultLocale) {
      priority = 1;
    }
    if (priority > 0) {
      const current = chosen.get(entry.id);
      if (current === undefined) {
        chosen.set(entry.id, { entry, priority, order });
      } else if (priority > current.priority) {
        chosen.set(entry.id, { entry, priority, order: current.order });
      }
    }
  }
  const selected = [...chosen.values()];
  if (wanted === state.options.defaultLocale) {
    return selected.map(({ entry }) => entry);
  }
  return selected
    .toSorted((left, right) => (left.entry.id < right.entry.id ? -1 : 1))
    .map(({ entry }) => entry);
}

function findEntry(
  state: AccessState,
  entries: readonly StoredEntry[],
  wantedEntry: { id: string; locale: string | undefined },
): StoredEntry | undefined {
  const { id, locale } = wantedEntry;
  const wanted = locale ?? state.options.defaultLocale;
  if (wanted === undefined) {
    const matches = entries.filter((entry) => entry.id === id);
    return matches.find((entry) => entry.locale === undefined) ?? matches[0];
  }
  return selectEntries(state, entries, locale).find((entry) => entry.id === id);
}

export function createContentAccess<C = CollectionsDefinition>(
  data: unknown,
  options: ContentAccessOptions = {},
): ContentAccess<C> {
  const collections = parseCollections(data, options);
  const known = [...collections.keys()];
  for (const name of options.buildOnly ?? []) {
    if (!known.includes(name)) {
      known.push(name);
    }
  }
  const state: AccessState = {
    collections,
    known,
    buildOnly: new Set(options.buildOnly),
    options,
    cache: new Map(),
  };
  const access = {
    getCollection(name: string, locale?: string): readonly StoredEntry[] {
      const entries = entriesFor(state, name);
      assertLocale(state, locale);
      const key = `${name}\0${locale ?? ""}`;
      const cached = state.cache.get(key);
      if (cached !== undefined) {
        return cached;
      }
      const selected = Object.freeze([...selectEntries(state, entries, locale)]);
      state.cache.set(key, selected);
      return selected;
    },
    getEntry(name: string, id: string, locale?: string): StoredEntry | undefined {
      const entries = entriesFor(state, name);
      assertLocale(state, locale);
      return findEntry(state, entries, { id, locale });
    },
    resolveReference(reference: unknown, locale?: string): StoredEntry {
      if (
        !isRecord(reference) ||
        typeof reference.collection !== "string" ||
        typeof reference.id !== "string" ||
        reference.id === ""
      ) {
        throw new TypeError(
          'kamski content: resolveReference expects a reference value such as { collection: "authors", id: "maya" }',
        );
      }
      const { collection } = reference;
      const { id } = reference;
      const entries = entriesFor(state, collection);
      assertLocale(state, locale);
      const entry = findEntry(state, entries, { id, locale });
      if (entry === undefined) {
        throw new Error(
          `kamski content: reference to collection ${shown(collection)} id ${shown(id)} has no entry`,
        );
      }
      return entry;
    },
    searchCollection(name: string, query: string, locale?: string): SearchResult<StoredEntry>[] {
      const entries = entriesFor(state, name);
      assertLocale(state, locale);
      const { searchFields } = state.options;
      const fields =
        searchFields !== undefined && Object.hasOwn(searchFields, name)
          ? searchFields[name]
          : undefined;
      if (fields === undefined || fields.length === 0) {
        throw new Error(
          `kamski content: collection ${shown(name)} declares no search fields: declare search: ["title", "body"] on the collection to search it`,
        );
      }
      const wanted = locale ?? state.options.defaultLocale;
      const pool =
        wanted === undefined ? entries : entries.filter((entry) => entry.locale === wanted);
      return searchEntries(pool, query, fields);
    },
  };
  return access as ContentAccess<C>;
}
