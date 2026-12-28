import { readFile, readdir, stat } from "node:fs/promises";
import { join, relative } from "node:path";
import type { AnyCollectionDefinition, CollectionsDefinition } from "@kamski-js/content";
import {
  applyDraftAndSearch,
  type CollectedCollection,
  type ContentEntry,
} from "./content-module.ts";
import {
  collectReferences,
  referenceCollectionsOf,
  schemaDescriptionOf,
  validateEntryData,
} from "./content-validate.ts";
import { toPosix } from "./shared.ts";
import { parseYaml } from "./yaml.ts";

export { contentModuleSource } from "./content-module.ts";
export type { ContentEntry } from "./content-module.ts";

export interface ContentI18n {
  defaultLocale: string;
  locales: readonly string[];
  missingContent?: string | undefined;
}

const DATA_EXTENSIONS = [".json", ".yaml", ".yml"];
const ID_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]*$/u;

async function scanDir(dir: string): Promise<string[]> {
  const files: string[] = [];
  const walk = async (current: string): Promise<void> => {
    const entries = await readdir(current, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const path = join(current, entry.name);
      if (entry.isDirectory()) {
        await walk(path);
      } else if (entry.isFile()) {
        files.push(path);
      }
    }
  };
  await walk(dir);
  return files.toSorted();
}

function splitFrontmatter(source: string): { body: string; frontmatter: string | null } {
  const normalized = source.replaceAll("\r\n", "\n");
  if (!normalized.startsWith("---\n")) {
    return { body: source, frontmatter: null };
  }
  const end = normalized.indexOf("\n---\n", 4);
  if (end === -1) {
    if (normalized.endsWith("\n---")) {
      return { body: "", frontmatter: normalized.slice(4, -4) };
    }
    return { body: source, frontmatter: null };
  }
  return { body: normalized.slice(end + 5), frontmatter: normalized.slice(4, end + 1) };
}

interface EntryFile {
  file: string;
  id: string;
  locale: string | undefined;
  relativeFile: string;
}

function entryFileOf(args: {
  collection: string;
  definition: AnyCollectionDefinition;
  dir: string;
  file: string;
  i18n: ContentI18n | undefined;
  root: string;
}): EntryFile {
  const { definition, dir, file, root } = args;
  const relativeFile = toPosix(relative(root, file));
  const inDir = toPosix(relative(dir, file));
  const extension =
    DATA_EXTENSIONS.find((candidate) => inDir.endsWith(candidate)) ??
    (inDir.endsWith(".md") ? ".md" : null);
  const allowed = definition.type === "data" ? DATA_EXTENSIONS : [".md"];
  if (extension === null || !allowed.includes(extension)) {
    throw new Error(
      `kamski content: ${relativeFile} has an unsupported extension: "${definition.type}" collections read ${allowed.join(", ")} files`,
    );
  }
  let stem = inDir.slice(0, -extension.length);
  let locale: string | undefined;
  if (definition.localized === true) {
    if (args.i18n === undefined) {
      throw new Error(
        `kamski content: collection "${args.collection}" declares localized: true but the config declares no i18n locales`,
      );
    }
    const suffix = stem.split(".").at(-1) as string;
    if (!args.i18n.locales.includes(suffix)) {
      throw new Error(
        `kamski content: ${relativeFile} must end with a declared locale (${args.i18n.locales.join(", ")}) before the extension, as in "hello.${args.i18n.defaultLocale}${extension}"`,
      );
    }
    locale = suffix;
    stem = stem.slice(0, -(suffix.length + 1));
  }
  const segments = stem.split("/");
  if (segments.some((segment) => !ID_SEGMENT.test(segment))) {
    throw new Error(
      `kamski content: ${relativeFile} produces the id "${stem}": entry ids are path segments of letters, digits, "-" and "_"`,
    );
  }
  return { file, id: stem, locale, relativeFile };
}

async function readEntryData(
  definition: AnyCollectionDefinition,
  entryFile: EntryFile,
): Promise<{ body: string | undefined; value: unknown }> {
  const source = await readFile(entryFile.file, "utf8");
  if (definition.type === "content") {
    const { body, frontmatter } = splitFrontmatter(source);
    const value =
      frontmatter === null || frontmatter.trim() === ""
        ? {}
        : parseYaml(frontmatter, entryFile.relativeFile);
    return { body, value };
  }
  if (entryFile.file.endsWith(".json")) {
    try {
      return { body: undefined, value: JSON.parse(source) as unknown };
    } catch (error) {
      throw new Error(`kamski content: ${entryFile.relativeFile} is not valid JSON`, {
        cause: error,
      });
    }
  }
  return { body: undefined, value: parseYaml(source, entryFile.relativeFile) };
}

export async function collectContentData(args: {
  declaration: CollectionsDefinition;
  i18n?: ContentI18n | undefined;
  preview?: boolean | undefined;
  root: string;
}): Promise<{
  collected: CollectedCollection[];
  content: Record<string, ContentEntry[]>;
  contentDirs: string[];
}> {
  const { declaration, root } = args;
  const names = Object.keys(declaration);
  for (const name of names) {
    const definition = declaration[name] as AnyCollectionDefinition;
    for (const target of referenceCollectionsOf(schemaDescriptionOf(definition.schema))) {
      if (!(target in declaration)) {
        throw new Error(
          `kamski content: collection "${name}" references undeclared collection "${target}": declare it in kamski.content.ts`,
        );
      }
    }
  }
  const collected: CollectedCollection[] = [];
  const contentDirs: string[] = [];
  for (const name of names) {
    const definition = declaration[name] as AnyCollectionDefinition;
    contentDirs.push(definition.dir);
    const dir = join(root, definition.dir);
    let dirStat;
    try {
      dirStat = await stat(dir);
    } catch {
      throw new Error(`kamski content: collection "${name}" dir does not exist: ${definition.dir}`);
    }
    if (!dirStat.isDirectory()) {
      throw new Error(
        `kamski content: collection "${name}" dir is not a directory: ${definition.dir}`,
      );
    }
    const files = await scanDir(dir);
    const seen = new Map<string, string>();
    const entries: ContentEntry[] = [];
    for (const file of files) {
      const entryFile = entryFileOf({
        collection: name,
        definition,
        dir,
        file,
        i18n: args.i18n,
        root,
      });
      const key = `${entryFile.locale ?? ""}\n${entryFile.id}`;
      const previous = seen.get(key);
      if (previous !== undefined) {
        throw new Error(
          `kamski content: duplicate entry id "${entryFile.id}" from ${previous} and ${entryFile.relativeFile} in collection "${name}"`,
        );
      }
      seen.set(key, entryFile.relativeFile);
      const { body, value } = await readEntryData(definition, entryFile);
      const data = validateEntryData({
        collection: name,
        file: entryFile.relativeFile,
        schema: definition.schema,
        value,
      });
      entries.push({
        ...(body === undefined ? {} : { body }),
        collection: name,
        data,
        id: entryFile.id,
        ...(entryFile.locale === undefined ? {} : { locale: entryFile.locale }),
      });
    }
    entries.splice(
      0,
      entries.length,
      ...entries.toSorted(
        (a, b) => a.id.localeCompare(b.id) || (a.locale ?? "").localeCompare(b.locale ?? ""),
      ),
    );
    const collection: CollectedCollection = { definition, entries, name };
    applyDraftAndSearch(collection, args.preview === true);
    collected.push(collection);
  }
  const idsByCollection = new Map<string, Set<string>>();
  for (const collection of collected) {
    idsByCollection.set(collection.name, new Set(collection.entries.map((entry) => entry.id)));
  }
  for (const collection of collected) {
    const description = schemaDescriptionOf(collection.definition.schema);
    for (const entry of collection.entries) {
      for (const reference of collectReferences(description, entry.data)) {
        if (reference.collection !== collection.name) {
          const targetIds = idsByCollection.get(reference.collection);
          if (targetIds !== undefined && !targetIds.has(reference.id)) {
            const path = reference.path
              .map((segment, index) =>
                typeof segment === "number"
                  ? `[${segment}]`
                  : index === 0
                    ? segment
                    : `.${segment}`,
              )
              .join("");
            const { dir } = collection.definition;
            const file = `${dir}/${entry.id}${entry.locale === undefined ? "" : `.${entry.locale}`}${collection.definition.type === "content" ? ".md" : ""}`;
            throw new Error(
              `kamski content: ${file}: ${path} references collection "${reference.collection}" id "${reference.id}", which does not exist`,
            );
          }
        }
      }
    }
  }
  const content: Record<string, ContentEntry[]> = {};
  for (const collection of collected) {
    content[collection.name] = collection.entries;
  }
  return { collected, content, contentDirs };
}

export { generateContentModule, type GenerateContentResult } from "./content-generate.ts";
