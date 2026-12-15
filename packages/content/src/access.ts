import type {
  CollectionEntry,
  CollectionNameOf,
  CollectionsDefinition,
  ContentAccess,
  Reference,
} from "./declare.ts";
import { isRecord, unknownKeyOf } from "@kamski-js/core/internal";
import { searchEntries } from "./search.ts";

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

const ENTRY_KEYS = new Set(["id", "locale", "collection", "data", "draft", "body", "html"]);

function assertEntryKeys(collection: string, value: Record<string, unknown>): void {
  const key = unknownKeyOf(value, ENTRY_KEYS);
  if (key !== undefined) {
    throw new Error(
      `kamski content: entry of collection "${collection}" has an unknown key "${key}": known keys are ${[...ENTRY_KEYS].join(", ")}`,
    );
  }
}

function assertEntry(collection: string, value: unknown): RuntimeEntry {
  if (!isRecord(value)) {
    throw new Error(`kamski content: entry of collection "${collection}" must be an object`);
  }
  assertEntryKeys(collection, value);
  const { id, locale, data, body, html } = value;
  if (typeof id !== "string" || id.length === 0) {
    throw new Error(`kamski content: entry of collection "${collection}" must have a string id`);
  }
  if (value.collection !== collection) {
    throw new Error(
      `kamski content: entry "${id}" declares collection ${JSON.stringify(value.collection)} inside collection "${collection}"`,
    );
  }
  if (!isRecord(data)) {
    throw new Error(
      `kamski content: entry "${id}" of collection "${collection}" must have a data object`,
    );
  }
  if (
    (body === undefined) !== (html === undefined) ||
    (body !== undefined && (typeof body !== "string" || typeof html !== "string"))
  ) {
    throw new Error(
      `kamski content: entry "${id}" of collection "${collection}" must carry body and html strings together`,
    );
  }
  if (locale !== undefined && (typeof locale !== "string" || locale.length === 0)) {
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
  return Object.freeze(
    typeof body === "string" && typeof html === "string" ? { ...base, body, html } : base,
  );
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

export interface ContentAccessOptions {
  locales?: readonly string[];
  defaultLocale?: string;
  missingContent?: "notFound" | "fallback";
  searchFields?: Readonly<Record<string, readonly string[]>>;
}

function searchInCollection(args: {
  name: string;
  query: string;
  locale: string | undefined;
  options: ContentAccessOptions | undefined;
  entriesOf(name: string): readonly RuntimeEntry[];
  effectiveLocale(locale: string | undefined): string | undefined;
  localizedNames: ReadonlySet<string>;
}): readonly { entry: RuntimeEntry; score: number }[] {
  const fields = args.options?.searchFields?.[args.name];
  if (fields === undefined) {
    throw new Error(
      `kamski content: collection "${args.name}" declares no search fields: declare search: ["title", "body"] in its collection definition to search it`,
    );
  }
  const wanted = args.effectiveLocale(args.locale);
  const pool =
    wanted === undefined || !args.localizedNames.has(args.name)
      ? args.entriesOf(args.name)
      : args.entriesOf(args.name).filter((entry) => entry.locale === wanted);
  return searchEntries(pool, args.query, fields);
}

export function createContentAccess<Defs extends CollectionsDefinition>(
  data: unknown,
  options?: ContentAccessOptions,
): ContentAccess<Defs> {
  if (!isRecord(data)) {
    throw new Error("kamski content: generated content data must be an object");
  }
  const collections = new Map<string, readonly RuntimeEntry[]>();
  const localizedCollections = new Map<string, readonly RuntimeEntry[]>();
  const localizedNames = new Set<string>();
  const byId = new Map<string, ReturnType<typeof indexEntries>>();
  for (const name of Object.keys(data)) {
    const value: unknown = data[name];
    if (!Array.isArray(value)) {
      throw new TypeError(`kamski content: collection "${name}" data must be an array of entries`);
    }
    const entries: RuntimeEntry[] = [];
    for (const entry of value) {
      entries.push(assertEntry(name, entry));
    }
    collections.set(name, Object.freeze(entries));
    if (entries.some((entry) => entry.locale !== undefined)) {
      localizedNames.add(name);
    }
    byId.set(name, indexEntries(name, entries));
  }
  const unknownCollection = (name: string): Error => {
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
        return entries as readonly CollectionEntry<Defs, Name>[];
      }
      const cacheKey = `${name}\0${wanted}`;
      const cached = localizedCollections.get(cacheKey);
      if (cached !== undefined) {
        return cached as readonly CollectionEntry<Defs, Name>[];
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
      return result as readonly CollectionEntry<Defs, Name>[];
    },
    getEntry<Name extends CollectionNameOf<Defs>>(
      name: Name,
      id: string,
      locale?: string,
    ): CollectionEntry<Defs, Name> | undefined {
      return findEntry(name, id, locale) as CollectionEntry<Defs, Name> | undefined;
    },
    searchCollection<Name extends CollectionNameOf<Defs>>(
      name: Name,
      query: string,
      locale?: string,
    ): readonly { entry: CollectionEntry<Defs, Name>; score: number }[] {
      return searchInCollection({
        effectiveLocale,
        entriesOf,
        locale,
        localizedNames,
        name,
        options,
        query,
      }) as unknown as readonly { entry: CollectionEntry<Defs, Name>; score: number }[];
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
      return entry as CollectionEntry<Defs, Name>;
    },
  };
}
