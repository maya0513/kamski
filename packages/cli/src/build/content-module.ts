import type { ResolvedI18nConfig } from "@kamski-js/i18n";
import type { CollectedCollection, CollectedContent } from "./content-collections.ts";

export function applyDraftAndSearch(collected: CollectedCollection, preview: boolean): void {
  const { definition, name } = collected;
  for (const field of definition.search ?? []) {
    if (field === "body") {
      if (definition.type !== "content") {
        throw new Error(
          `kamski content: collection "${name}" search field "body" belongs to content collections; data collections name data fields`,
        );
      }
    } else if (!collected.entries.some((entry) => field in entry.data)) {
      throw new Error(
        `kamski content: collection "${name}" search field "${field}" is not a data field of any entry: name a field the schema produces`,
      );
    }
  }
  if (definition.draft === undefined) {
    return;
  }
  const field = definition.draft;
  for (const entry of collected.entries) {
    const value = entry.data[field];
    if (typeof value !== "boolean") {
      throw new TypeError(
        `kamski content: collection "${name}" entry "${entry.id}" draft field "${field}" must be a boolean in the schema output: declare it as v.boolean() with a default`,
      );
    }
    if (value) {
      entry.draft = true;
    }
  }
  if (!preview) {
    collected.entries = collected.entries.filter((entry) => entry.draft !== true);
  }
}

export function contentModuleSource(args: {
  content: CollectedContent | null;
  i18n?: ResolvedI18nConfig | undefined;
  contentFile?: string | undefined;
  searchFields?: Readonly<Record<string, readonly string[]>> | undefined;
}): string {
  const { content, i18n, searchFields } = args;
  const contentFile = args.contentFile ?? "kamski.content.ts";
  const options = {
    ...(i18n === undefined
      ? {}
      : {
          defaultLocale: i18n.defaultLocale,
          locales: i18n.locales,
          missingContent: i18n.missingContent,
        }),
    ...(searchFields === undefined || Object.keys(searchFields).length === 0
      ? {}
      : { searchFields }),
  };
  const head =
    content === null
      ? "// kamski build が生成するコンテンツアクセス。手で編集しないこと。\n" +
        'import { createContentAccess } from "@kamski-js/content/internal";\n' +
        'import type { CollectionEntry, CollectionNameOf } from "@kamski-js/content";\n\n' +
        "type Collections = Record<string, never>;\n\n" +
        "const access = createContentAccess<Collections>({});\n\n" +
        "export type CollectionName = CollectionNameOf<Collections>;\n\n" +
        "export type Entry<Name extends CollectionName> = CollectionEntry<Collections, Name>;\n"
      : "// kamski build が生成するコンテンツアクセス。手で編集しないこと。\n" +
        `import type collections from "../${contentFile}";\n` +
        'import { createContentAccess } from "@kamski-js/content/internal";\n' +
        'import type { CollectionEntry, CollectionNameOf } from "@kamski-js/content";\n\n' +
        `const access = createContentAccess<typeof collections>(${JSON.stringify(content)}${Object.keys(options).length === 0 ? "" : `, ${JSON.stringify(options)}`});\n\n` +
        "export type CollectionName = CollectionNameOf<typeof collections>;\n\n" +
        "export type Entry<Name extends CollectionName> = CollectionEntry<typeof collections, Name>;\n";
  return (
    `${head}\n` +
    `export const getCollection = access.getCollection;\n` +
    `export const getEntry = access.getEntry;\n` +
    `export const resolveReference = access.resolveReference;\n` +
    `export const searchCollection = access.searchCollection;\n`
  );
}
