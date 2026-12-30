import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { CollectionsDefinition } from "@kamski-js/content";
import { assertCollectionsModule } from "@kamski-js/content/internal";
import {
  assertDirectiveRegistry,
  renderMarkdown,
  type DirectiveRegistry,
} from "@kamski-js/frontend/internal/markdown";
import { collectContentData, type ContentI18n } from "./content-collections.ts";
import {
  contentModuleSource,
  type CollectedCollection,
  type ContentEntry,
} from "./content-module.ts";
import { isRecord, toPosix } from "./shared.ts";

export interface GenerateContentResult {
  buildOnly: string[];
  collected: CollectedCollection[];
  content: Record<string, ContentEntry[]> | null;
  contentDirs: string[];
  declaration: CollectionsDefinition | null;
  notes: string[];
  searchFields: Record<string, string[]>;
}

async function loadDirectives(args: {
  buildBundle(entry: string, outDir: string): Promise<unknown>;
  markdownFile: string;
  root: string;
  workDir: string;
}): Promise<DirectiveRegistry | undefined> {
  const declarationFile = join(args.root, args.markdownFile);
  if (!existsSync(declarationFile)) {
    return undefined;
  }
  const discoveryDir = join(args.workDir, "internal", "markdown-discovery");
  await mkdir(discoveryDir, { recursive: true });
  const discoveryEntry = join(discoveryDir, "entry-markdown.ts");
  await writeFile(
    discoveryEntry,
    `import declaration from ${JSON.stringify(toPosix(declarationFile))};\nexport default declaration;\n`,
  );
  await args.buildBundle(discoveryEntry, discoveryDir);
  const bundled = join(discoveryDir, "entry-markdown.js");
  const module = (await import(
    `${pathToFileURL(bundled).href}?t=${Date.now()}-${Math.random()}`
  )) as unknown;
  if (!isRecord(module) || !("default" in module)) {
    throw new Error(
      `kamski markdown: ${args.markdownFile} must default-export defineDirectives({ ... })`,
    );
  }
  return assertDirectiveRegistry(module.default, args.markdownFile);
}

function validateDirectiveBodies(
  collected: readonly CollectedCollection[],
  directives: DirectiveRegistry | undefined,
): void {
  for (const collection of collected) {
    for (const entry of collection.entries) {
      if (entry.body?.includes("::") === true) {
        renderMarkdown(entry.body, {
          directives,
          source: `${collection.name}/${entry.id}`,
        });
      }
    }
  }
}

export async function generateContentModule(args: {
  buildBundle(entry: string, outDir: string): Promise<unknown>;
  contentFile?: string | undefined;
  markdownFile?: string | undefined;
  i18n?: ContentI18n | undefined;
  preview?: boolean | undefined;
  root: string;
  workDir: string;
}): Promise<GenerateContentResult> {
  const { root, workDir } = args;
  const markdownFileName = args.markdownFile ?? "kamski.markdown.ts";
  const directives = await loadDirectives({
    buildBundle: async (entry, outDir) => args.buildBundle(entry, outDir),
    markdownFile: markdownFileName,
    root,
    workDir,
  });
  const contentFileName = args.contentFile ?? "kamski.content.ts";
  const declarationFile = join(root, contentFileName);
  const internalDir = join(workDir, "internal");
  await mkdir(internalDir, { recursive: true });
  if (!existsSync(declarationFile)) {
    const source = contentModuleSource({ content: null });
    await writeFile(join(workDir, "content.ts"), source);
    await writeFile(join(internalDir, "content-runtime.ts"), source);
    return {
      buildOnly: [],
      collected: [],
      content: null,
      contentDirs: [],
      declaration: null,
      notes: [],
      searchFields: {},
    };
  }
  const discoveryDir = join(internalDir, "content-discovery");
  await mkdir(discoveryDir, { recursive: true });
  const discoveryEntry = join(discoveryDir, "entry-content.ts");
  await writeFile(
    discoveryEntry,
    `import declaration from ${JSON.stringify(toPosix(declarationFile))};\nexport default declaration;\n`,
  );
  await args.buildBundle(discoveryEntry, discoveryDir);
  const bundled = join(discoveryDir, "entry-content.js");
  const module = (await import(
    `${pathToFileURL(bundled).href}?t=${Date.now()}-${Math.random()}`
  )) as unknown;
  if (!isRecord(module) || !("default" in module)) {
    throw new Error(
      `kamski content: ${contentFileName} must default-export defineCollections({ ... })`,
    );
  }
  const declaration = assertCollectionsModule(module);
  const { collected, content, contentDirs } = await collectContentData({
    declaration,
    i18n: args.i18n,
    preview: args.preview,
    root,
  });
  validateDirectiveBodies(collected, directives);
  const buildOnly = collected
    .filter((collection) => collection.definition.runtime === "build")
    .map((collection) => collection.name);
  const searchFields: Record<string, string[]> = {};
  for (const collection of collected) {
    if (collection.definition.search !== undefined) {
      searchFields[collection.name] = [...collection.definition.search];
    }
  }
  const declarationImport = `../${contentFileName}`;
  await writeFile(
    join(workDir, "content.ts"),
    contentModuleSource({
      buildOnly,
      content,
      contentFile: declarationImport,
      i18n: args.i18n,
      ...(directives === undefined ? {} : { markdownFile: markdownFileName }),
      searchFields,
    }),
  );
  const runtimeContent: Record<string, ContentEntry[]> = {};
  for (const collection of collected) {
    if (collection.definition.runtime !== "build") {
      runtimeContent[collection.name] = collection.entries;
    }
  }
  await writeFile(
    join(internalDir, "content-runtime.ts"),
    contentModuleSource({
      buildOnly,
      content: runtimeContent,
      contentFile: `../${declarationImport}`,
      i18n: args.i18n,
      ...(directives === undefined ? {} : { markdownFile: markdownFileName }),
      runtimeVariant: true,
      searchFields,
    }),
  );
  const notes: string[] = [];
  if (args.i18n?.missingContent === "notFound") {
    for (const collection of collected) {
      if (collection.definition.localized !== true) {
        continue;
      }
      const byId = new Map<string, Set<string>>();
      for (const entry of collection.entries) {
        const locales = byId.get(entry.id) ?? new Set<string>();
        locales.add(entry.locale as string);
        byId.set(entry.id, locales);
      }
      for (const [id, locales] of [...byId.entries()].toSorted((a, b) =>
        a[0].localeCompare(b[0]),
      )) {
        for (const locale of args.i18n.locales) {
          if (!locales.has(locale)) {
            notes.push(`collection "${collection.name}" entry "${id}" has no ${locale} version`);
          }
        }
      }
    }
  }
  return {
    buildOnly,
    collected,
    content,
    contentDirs,
    declaration,
    notes,
    searchFields,
  };
}
