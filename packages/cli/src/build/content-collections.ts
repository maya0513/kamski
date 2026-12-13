import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { scanFiles } from "./build-helpers.ts";
import {
  collectReferences,
  formatFieldPath,
  referenceCollectionsOf,
  schemaDescriptionOf,
  validateEntryData,
} from "./content-validate.ts";
import type { FrameworkAlias } from "./framework-paths.ts";
import { writeFileWithDirs } from "@kamski-js/core/node";
import { parseYaml } from "./yaml.ts";
import {
  type AnyCollectionDefinition,
  assertCollectionsModule,
  type CollectionsDefinition,
} from "@kamski-js/frontend/internal/content";
import type { ResolvedI18nConfig } from "@kamski-js/frontend/internal/build";
import type {
  parseFrontmatter as parseFrontmatterType,
  renderMarkdown as renderMarkdownType,
} from "@kamski-js/frontend/internal/markdown";

export interface CollectedEntry {
  id: string;
  locale?: string;
  collection: string;
  data: Record<string, unknown>;
  body?: string;
  html?: string;
}

export type CollectedContent = Record<string, CollectedEntry[]>;

const ID_SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/u;
const CONTENT_EXTENSIONS = new Set([".md"]);
const DATA_EXTENSIONS = new Set([".json", ".yaml", ".yml"]);

function entryId(collection: string, file: string, extension: string): string {
  const stem = file.slice(0, -extension.length);
  const segments = stem.split("/");
  if (segments.some((segment) => !ID_SEGMENT_PATTERN.test(segment))) {
    throw new Error(
      `kamski content: collection "${collection}" file ${file} produces the id ${JSON.stringify(stem)}: id segments must start with a letter or digit and contain letters, digits, ".", "_" and "-"`,
    );
  }
  return stem;
}

function entryIdentity(args: {
  collection: string;
  definition: AnyCollectionDefinition;
  file: string;
  extension: string;
  i18n: ResolvedI18nConfig | undefined;
}): { id: string; locale?: string } {
  const stem = args.file.slice(0, -args.extension.length);
  if (args.definition.localized !== true) {
    return { id: entryId(args.collection, args.file, args.extension) };
  }
  if (args.i18n === undefined) {
    throw new Error(
      `kamski content: collection "${args.collection}" declares localized: true but kamski.config.ts declares no i18n`,
    );
  }
  const dot = stem.lastIndexOf(".");
  const locale = dot === -1 ? "" : stem.slice(dot + 1);
  if (!args.i18n.locales.includes(locale)) {
    throw new Error(
      `kamski content: collection "${args.collection}" file ${args.definition.dir}/${args.file} must end with a declared locale before the extension (${args.i18n.locales.map((entry) => `.${entry}${args.extension}`).join(", ")})`,
    );
  }
  const idFile = `${stem.slice(0, dot)}${args.extension}`;
  return { id: entryId(args.collection, idFile, args.extension), locale };
}

function parseDataValue(source: string, displayFile: string, extension: string): unknown {
  if (extension !== ".json") {
    return parseYaml(source, displayFile);
  }
  try {
    const parsed: unknown = JSON.parse(source);
    return parsed;
  } catch (error) {
    throw new Error(`kamski content: ${displayFile} is not valid JSON: ${String(error)}`, {
      cause: error,
    });
  }
}

interface MarkdownModule {
  parseFrontmatter: typeof parseFrontmatterType;
  renderMarkdown: typeof renderMarkdownType;
}

let markdownModule: Promise<MarkdownModule> | null = null;

async function readEntry(args: {
  root: string;
  collection: string;
  definition: AnyCollectionDefinition;
  file: string;
  i18n: ResolvedI18nConfig | undefined;
}): Promise<CollectedEntry> {
  const { collection, definition, file, root } = args;
  const displayFile = `${definition.dir}/${file}`;
  const source = await readFile(join(root, definition.dir, file), "utf8");
  if (definition.type === "content") {
    markdownModule ??= import("@kamski-js/frontend/internal/markdown");
    const { parseFrontmatter, renderMarkdown } = await markdownModule;
    const { data, body } = parseFrontmatter(source, displayFile);
    const identity = entryIdentity({
      collection,
      definition,
      extension: ".md",
      file,
      i18n: args.i18n,
    });
    return {
      ...identity,
      collection,
      data: validateEntryData({
        collection,
        file: displayFile,
        schema: definition.schema,
        value: data,
      }),
      body,
      html: renderMarkdown(body),
    };
  }
  const extension = extname(file),
    value = parseDataValue(source, displayFile, extension);
  const identity = entryIdentity({ collection, definition, extension, file, i18n: args.i18n });
  return {
    ...identity,
    collection,
    data: validateEntryData({ collection, file: displayFile, schema: definition.schema, value }),
  };
}

async function collectCollection(args: {
  root: string;
  collection: string;
  definition: AnyCollectionDefinition;
  i18n: ResolvedI18nConfig | undefined;
}): Promise<{ entries: CollectedEntry[]; fileById: Map<string, string> }> {
  const { collection, definition, root } = args;
  const dirAbs = join(root, definition.dir);
  const info = await stat(dirAbs).catch(() => null);
  if (info === null) {
    throw new Error(
      `kamski content: collection "${collection}" dir does not exist: ${definition.dir}`,
    );
  }
  if (!info.isDirectory()) {
    throw new Error(
      `kamski content: collection "${collection}" dir is not a directory: ${definition.dir}`,
    );
  }
  const extensions = definition.type === "content" ? CONTENT_EXTENSIONS : DATA_EXTENSIONS;
  const scanned = await scanFiles(dirAbs);
  const files = scanned.filter((file) => !file.startsWith(".") && !file.includes("/."));
  for (const file of files) {
    if (!extensions.has(extname(file))) {
      const expected = [...extensions].join(", ");
      throw new Error(
        `kamski content: collection "${collection}" file ${definition.dir}/${file} has an unsupported extension: "${definition.type}" collections read ${expected} files`,
      );
    }
  }
  const read = await Promise.all(
    files.map(async (file) => ({
      entry: await readEntry({ root, collection, definition, file, i18n: args.i18n }),
      file,
    })),
  );
  const entries: CollectedEntry[] = [];
  const fileById = new Map<string, string>();
  for (const { entry, file } of read) {
    const key = `${entry.locale ?? ""}\0${entry.id}`;
    const existing = fileById.get(key);
    if (existing !== undefined) {
      throw new Error(
        `kamski content: collection "${collection}" has a duplicate entry id ${JSON.stringify(entry.id)}${entry.locale === undefined ? "" : ` for locale ${entry.locale}`} from ${existing} and ${definition.dir}/${file}`,
      );
    }
    fileById.set(key, `${definition.dir}/${file}`);
    entries.push(entry);
  }
  entries.sort(compareEntries);
  return { entries, fileById };
}

function compareEntries(a: CollectedEntry, b: CollectedEntry): number {
  if (a.id !== b.id) {
    return a.id < b.id ? -1 : 1;
  }
  return String(a.locale).localeCompare(String(b.locale));
}

function missingVersionNotes(
  collectedAll: CollectedCollection[],
  i18n: ResolvedI18nConfig,
): string[] {
  return collectedAll.flatMap((collected) => missingNotesForCollection(collected, i18n));
}

function missingNotesForCollection(
  collected: CollectedCollection,
  i18n: ResolvedI18nConfig,
): string[] {
  const { definition, entries, name } = collected;
  if (definition.localized !== true) {
    return [];
  }
  const ids = [...new Set(entries.map((entry) => entry.id))].toSorted();
  const notes: string[] = [];
  for (const id of ids) {
    for (const locale of i18n.locales) {
      if (!entries.some((entry) => entry.id === id && entry.locale === locale)) {
        notes.push(
          `kamski content: collection "${name}" entry ${JSON.stringify(id)} has no ${locale} version${i18n.missingContent === "fallback" ? `; the ${i18n.defaultLocale} version is used` : ""}`,
        );
      }
    }
  }
  return notes;
}

interface CollectedCollection {
  name: string;
  definition: AnyCollectionDefinition;
  entries: CollectedEntry[];
  fileById: Map<string, string>;
}

interface CheckedEntry {
  entry: CollectedEntry;
  references: ReturnType<typeof collectReferences>;
}

function assertTargetReferences(args: {
  checked: CheckedEntry[];
  fileById: Map<string, string>;
  targetIds: Set<string>;
  targetName: string;
}): void {
  const { checked, fileById, targetIds, targetName } = args;
  for (const { entry, references } of checked) {
    for (const reference of references) {
      if (reference.collection === targetName && !targetIds.has(reference.id)) {
        throw new Error(
          `kamski content: ${fileById.get(`${entry.locale ?? ""}\0${entry.id}`)}: ${formatFieldPath(reference.path)} references collection "${reference.collection}" id ${JSON.stringify(reference.id)}, which has no entry`,
        );
      }
    }
  }
}

function assertReferences(collectedAll: CollectedCollection[]): void {
  const targetIdsByName = new Map<string, Set<string>>();
  for (const { name, definition, entries, fileById } of collectedAll) {
    const description = schemaDescriptionOf(definition.schema);
    const targetNames = referenceCollectionsOf(description);
    if (targetNames.length > 0) {
      const checked = entries.map((entry) => ({
        entry,
        references: collectReferences(description, entry.data),
      }));
      for (const targetName of targetNames) {
        const target = collectedAll.find((candidate) => candidate.name === targetName);
        if (target === undefined) {
          throw new Error(
            `kamski content: collection "${name}" references undeclared collection "${targetName}": declare it in the content declaration file`,
          );
        }
        let targetIds = targetIdsByName.get(targetName);
        if (targetIds === undefined) {
          targetIds = new Set(target.entries.map((entry) => entry.id));
          targetIdsByName.set(targetName, targetIds);
        }
        assertTargetReferences({ checked, fileById, targetIds, targetName });
      }
    }
  }
}

export async function collectContentData(args: {
  root: string;
  declaration: CollectionsDefinition;
  i18n?: ResolvedI18nConfig | undefined;
}): Promise<{ content: CollectedContent; contentDirs: string[]; notes: string[] }> {
  const collectedAll = await Promise.all(
    Object.entries(args.declaration).map(
      async ([name, definition]): Promise<CollectedCollection> => {
        const { entries, fileById } = await collectCollection({
          root: args.root,
          collection: name,
          definition,
          i18n: args.i18n,
        });
        return { name, definition, entries, fileById };
      },
    ),
  );
  const content: CollectedContent = {};
  const contentDirs: string[] = [];
  for (const { name, definition, entries } of collectedAll) {
    contentDirs.push(definition.dir);
    content[name] = entries;
  }
  assertReferences(collectedAll);
  const notes = args.i18n === undefined ? [] : missingVersionNotes(collectedAll, args.i18n);
  return { content, contentDirs, notes };
}

export function contentModuleSource(
  content: CollectedContent | null,
  i18n?: ResolvedI18nConfig,
  contentFile = "kamski.content.ts",
): string {
  const head =
    content === null
      ? "// kamski build が生成するコンテンツアクセス。手で編集しないこと。\n" +
        'import { createContentAccess } from "@kamski-js/frontend/internal/content";\n' +
        'import type { CollectionEntry, CollectionNameOf } from "@kamski-js/frontend/content";\n\n' +
        "type Collections = Record<string, never>;\n\n" +
        "const access = createContentAccess<Collections>({});\n\n" +
        "export type CollectionName = CollectionNameOf<Collections>;\n\n" +
        "export type Entry<Name extends CollectionName> = CollectionEntry<Collections, Name>;\n"
      : "// kamski build が生成するコンテンツアクセス。手で編集しないこと。\n" +
        `import type collections from "../${contentFile}";\n` +
        'import { createContentAccess } from "@kamski-js/frontend/internal/content";\n' +
        'import type { CollectionEntry, CollectionNameOf } from "@kamski-js/frontend/content";\n\n' +
        `const access = createContentAccess<typeof collections>(${JSON.stringify(content)}${i18n === undefined ? "" : `, ${JSON.stringify({ defaultLocale: i18n.defaultLocale, locales: i18n.locales, missingContent: i18n.missingContent })}`});\n\n` +
        "export type CollectionName = CollectionNameOf<typeof collections>;\n\n" +
        "export type Entry<Name extends CollectionName> = CollectionEntry<typeof collections, Name>;\n";
  return (
    `${head}\n` +
    `export const getCollection = access.getCollection;\n` +
    `export const getEntry = access.getEntry;\n` +
    `export const resolveReference = access.resolveReference;\n`
  );
}

export type ContentBundleBuilder = (
  entry: string,
  outDir: string,
  alias: FrameworkAlias[],
) => Promise<void>;

export async function generateContentModule(args: {
  root: string;
  workDir: string;
  alias: FrameworkAlias[];
  buildBundle: ContentBundleBuilder;
  i18n?: ResolvedI18nConfig | undefined;
  contentFile?: string | undefined;
}): Promise<{ contentDirs: string[]; notes: string[] }> {
  const declarationFile = join(args.root, args.contentFile ?? "kamski.content.ts");
  const target = join(args.workDir, "content.ts");
  if (!existsSync(declarationFile)) {
    await writeFileWithDirs(target, contentModuleSource(null));
    return { contentDirs: [], notes: [] };
  }
  const entry = join(args.workDir, "internal", "entry-content.ts");
  await writeFileWithDirs(
    entry,
    [
      `import declaration from ${JSON.stringify(declarationFile)};`,
      "export default declaration;",
      "",
    ].join("\n"),
  );
  const outDir = join(args.workDir, "internal", "content-discovery");
  await args.buildBundle(entry, outDir, args.alias);
  const loaded: unknown = await import(
    `${pathToFileURL(join(outDir, "entry-content.js")).href}?t=${crypto.randomUUID()}`
  );
  const declaration = assertCollectionsModule(loaded);
  const { content, contentDirs, notes } = await collectContentData({
    declaration,
    i18n: args.i18n,
    root: args.root,
  });
  await writeFileWithDirs(target, contentModuleSource(content, args.i18n, args.contentFile));
  return { contentDirs, notes };
}
