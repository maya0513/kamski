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
import { writeFileWithDirs } from "./write-file.ts";
import { parseYaml } from "./yaml.ts";
import {
  assertCollectionsModule,
  type AnyCollectionDefinition,
  type CollectionsDefinition,
} from "../content/declare.ts";
import { parseFrontmatter, renderMarkdown } from "../render/markdown.ts";

export interface CollectedEntry {
  id: string;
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

async function readEntry(args: {
  root: string;
  collection: string;
  definition: AnyCollectionDefinition;
  file: string;
}): Promise<CollectedEntry> {
  const { collection, definition, file, root } = args;
  const displayFile = `${definition.dir}/${file}`;
  const source = await readFile(join(root, definition.dir, file), "utf8");
  if (definition.type === "content") {
    const { data, body } = parseFrontmatter(source, displayFile);
    return {
      id: entryId(collection, file, ".md"),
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
  return {
    id: entryId(collection, file, extension),
    collection,
    data: validateEntryData({ collection, file: displayFile, schema: definition.schema, value }),
  };
}

async function collectCollection(args: {
  root: string;
  collection: string;
  definition: AnyCollectionDefinition;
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
      entry: await readEntry({ root, collection, definition, file }),
      file,
    })),
  );
  const entries: CollectedEntry[] = [];
  const fileById = new Map<string, string>();
  for (const { entry, file } of read) {
    const existing = fileById.get(entry.id);
    if (existing !== undefined) {
      throw new Error(
        `kamski content: collection "${collection}" has a duplicate entry id ${JSON.stringify(entry.id)} from ${existing} and ${definition.dir}/${file}`,
      );
    }
    fileById.set(entry.id, `${definition.dir}/${file}`);
    entries.push(entry);
  }
  entries.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { entries, fileById };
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
          `kamski content: ${fileById.get(entry.id)}: ${formatFieldPath(reference.path)} references collection "${reference.collection}" id ${JSON.stringify(reference.id)}, which has no entry`,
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
            `kamski content: collection "${name}" references undeclared collection "${targetName}": declare it in kamski.content.ts`,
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
}): Promise<{ content: CollectedContent; contentDirs: string[] }> {
  const collectedAll = await Promise.all(
    Object.entries(args.declaration).map(
      async ([name, definition]): Promise<CollectedCollection> => {
        const { entries, fileById } = await collectCollection({
          root: args.root,
          collection: name,
          definition,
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
  return { content, contentDirs };
}

export function contentModuleSource(content: CollectedContent | null): string {
  const head =
    content === null
      ? "// kamski build が生成するコンテンツアクセス。手で編集しないこと。\n" +
        'import { createContentAccess } from "@kamski-js/frontend/internal";\n' +
        'import type { CollectionEntry, CollectionNameOf } from "@kamski-js/frontend/content";\n\n' +
        "type Collections = Record<string, never>;\n\n" +
        "const access = createContentAccess<Collections>({});\n\n" +
        "export type CollectionName = CollectionNameOf<Collections>;\n\n" +
        "export type Entry<Name extends CollectionName> = CollectionEntry<Collections, Name>;\n"
      : "// kamski build が生成するコンテンツアクセス。手で編集しないこと。\n" +
        'import type collections from "../kamski.content.ts";\n' +
        'import { createContentAccess } from "@kamski-js/frontend/internal";\n' +
        'import type { CollectionEntry, CollectionNameOf } from "@kamski-js/frontend/content";\n\n' +
        `const access = createContentAccess<typeof collections>(${JSON.stringify(content)});\n\n` +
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
}): Promise<{ contentDirs: string[] }> {
  const declarationFile = join(args.root, "kamski.content.ts");
  const target = join(args.workDir, "content.ts");
  if (!existsSync(declarationFile)) {
    await writeFileWithDirs(target, contentModuleSource(null));
    return { contentDirs: [] };
  }
  const entry = join(args.workDir, "entry-content.ts");
  await writeFileWithDirs(
    entry,
    [
      `import declaration from ${JSON.stringify(declarationFile)};`,
      "export default declaration;",
      "",
    ].join("\n"),
  );
  const outDir = join(args.workDir, "content-discovery");
  await args.buildBundle(entry, outDir, args.alias);
  const loaded: unknown = await import(
    `${pathToFileURL(join(outDir, "entry-content.js")).href}?t=${crypto.randomUUID()}`
  );
  const declaration = assertCollectionsModule(loaded);
  const { content, contentDirs } = await collectContentData({ root: args.root, declaration });
  await writeFileWithDirs(target, contentModuleSource(content));
  return { contentDirs };
}
