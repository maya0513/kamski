import type {
  CollectionEntry,
  CollectionNameOf,
  CollectionsDefinition,
  ContentAccess,
  Reference,
} from "./declare.ts";

interface RuntimeEntry {
  readonly id: string;
  readonly collection: string;
  readonly data: Record<string, unknown>;
  readonly body?: string;
  readonly html?: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function deepFreeze(value: unknown): void {
  if (typeof value === "object" && value !== null) {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
}

const ENTRY_KEYS = new Set(["id", "collection", "data", "body", "html"]);

function assertEntry(collection: string, value: unknown): RuntimeEntry {
  if (!isRecord(value)) {
    throw new Error(`kamski content: entry of collection "${collection}" must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (!ENTRY_KEYS.has(key)) {
      throw new Error(
        `kamski content: entry of collection "${collection}" has an unknown key: ${key}`,
      );
    }
  }
  if (typeof value.id !== "string" || value.id.length === 0) {
    throw new Error(`kamski content: entry of collection "${collection}" must have a string id`);
  }
  if (value.collection !== collection) {
    throw new Error(
      `kamski content: entry "${value.id}" declares collection ${JSON.stringify(value.collection)} inside collection "${collection}"`,
    );
  }
  if (!isRecord(value.data)) {
    throw new Error(
      `kamski content: entry "${value.id}" of collection "${collection}" must have a data object`,
    );
  }
  const { body, html } = value;
  if (
    (body === undefined) !== (html === undefined) ||
    (body !== undefined && (typeof body !== "string" || typeof html !== "string"))
  ) {
    throw new Error(
      `kamski content: entry "${value.id}" of collection "${collection}" must carry body and html strings together`,
    );
  }
  deepFreeze(value.data);
  return Object.freeze(
    typeof body === "string" && typeof html === "string"
      ? { id: value.id, collection, data: value.data, body, html }
      : { id: value.id, collection, data: value.data },
  );
}

export function createContentAccess<Defs extends CollectionsDefinition>(
  data: unknown,
): ContentAccess<Defs> {
  if (!isRecord(data)) {
    throw new Error("kamski content: generated content data must be an object");
  }
  const collections = new Map<string, readonly RuntimeEntry[]>();
  const byId = new Map<string, Map<string, RuntimeEntry>>();
  for (const [name, value] of Object.entries(data)) {
    if (!Array.isArray(value)) {
      throw new TypeError(`kamski content: collection "${name}" data must be an array of entries`);
    }
    const entries = value.map((entry) => assertEntry(name, entry));
    const index = new Map<string, RuntimeEntry>();
    for (const entry of entries) {
      if (index.has(entry.id)) {
        throw new Error(
          `kamski content: collection "${name}" has a duplicate entry id: ${entry.id}`,
        );
      }
      index.set(entry.id, entry);
    }
    collections.set(name, Object.freeze(entries));
    byId.set(name, index);
  }
  const knownNames = [...collections.keys()].join(", ");
  const entriesOf = (name: string): readonly RuntimeEntry[] => {
    const entries = collections.get(name);
    if (entries === undefined) {
      throw new Error(
        `kamski content: unknown collection ${JSON.stringify(name)} (declared collections: ${knownNames === "" ? "none" : knownNames})`,
      );
    }
    return entries;
  };
  return {
    getCollection<Name extends CollectionNameOf<Defs>>(
      name: Name,
    ): readonly CollectionEntry<Defs, Name>[] {
      return entriesOf(name) as readonly CollectionEntry<Defs, Name>[];
    },
    getEntry<Name extends CollectionNameOf<Defs>>(
      name: Name,
      id: string,
    ): CollectionEntry<Defs, Name> | undefined {
      entriesOf(name);
      return byId.get(name)?.get(id) as CollectionEntry<Defs, Name> | undefined;
    },
    resolveReference<Name extends CollectionNameOf<Defs>>(
      reference: Reference<Name>,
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
      entriesOf(reference.collection);
      const entry = byId.get(reference.collection)?.get(reference.id);
      if (entry === undefined) {
        throw new Error(
          `kamski content: reference to collection "${reference.collection}" id ${JSON.stringify(reference.id)} has no entry`,
        );
      }
      return entry as CollectionEntry<Defs, Name>;
    },
  };
}
