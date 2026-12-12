import type {
  CollectionEntry,
  CollectionNameOf,
  CollectionsDefinition,
  ContentAccess,
  Reference,
} from "./declare.ts";
import { isRecord } from "../record.ts";

interface RuntimeEntry {
  readonly id: string;
  readonly collection: string;
  readonly data: Record<string, unknown>;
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

function assertEntry(collection: string, value: unknown): RuntimeEntry {
  if (!isRecord(value)) {
    throw new Error(`kamski content: entry of collection "${collection}" must be an object`);
  }
  for (const key of Object.keys(value)) {
    if (
      key !== "id" &&
      key !== "collection" &&
      key !== "data" &&
      key !== "body" &&
      key !== "html"
    ) {
      throw new Error(
        `kamski content: entry of collection "${collection}" has an unknown key: ${key}`,
      );
    }
  }
  const { id, data, body, html } = value;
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
  deepFreeze(data);
  return Object.freeze(
    typeof body === "string" && typeof html === "string"
      ? { id, collection, data, body, html }
      : { id, collection, data },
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
  for (const name of Object.keys(data)) {
    const value: unknown = data[name];
    if (!Array.isArray(value)) {
      throw new TypeError(`kamski content: collection "${name}" data must be an array of entries`);
    }
    const entries: RuntimeEntry[] = [];
    for (const entry of value) {
      entries.push(assertEntry(name, entry));
    }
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
      const index = byId.get(name);
      if (index === undefined) {
        throw unknownCollection(name);
      }
      return index.get(id) as CollectionEntry<Defs, Name> | undefined;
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
      const index = byId.get(reference.collection);
      if (index === undefined) {
        throw unknownCollection(reference.collection);
      }
      const entry = index.get(reference.id);
      if (entry === undefined) {
        throw new Error(
          `kamski content: reference to collection "${reference.collection}" id ${JSON.stringify(reference.id)} has no entry`,
        );
      }
      return entry as CollectionEntry<Defs, Name>;
    },
  };
}
