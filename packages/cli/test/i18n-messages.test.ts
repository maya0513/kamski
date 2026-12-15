import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  collectDictionaries,
  generateI18nModule,
  i18nModuleSource,
  unusedMessageNotes,
} from "../src/build/i18n-messages.ts";
import { resolveConfig } from "@kamski-js/frontend/internal";
import { validateI18nConfig } from "@kamski-js/i18n";

const config = validateI18nConfig({ locales: ["en", "ja"] }, "en");

async function appRoot(files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "kamski-i18n-"));
  await mkdir(join(root, "messages"), { recursive: true });
  await Promise.all(
    Object.entries(files).map(async ([name, source]) =>
      writeFile(join(root, "messages", name), source),
    ),
  );
  return root;
}

const bundleOk = async (_entry: string, outDir: string): Promise<void> => {
  await mkdir(outDir, { recursive: true });
  const name = outDir.endsWith("-ja") ? "ja" : "en";
  await writeFile(
    join(outDir, `entry-messages-${name}.js`),
    `export default { greeting: "hi ${name}" };\n`,
  );
};

describe("i18nModuleSource", () => {
  it("emits never key types for an empty default dictionary", () => {
    const source = i18nModuleSource({ config, dictionaries: {} });
    expect(source).toContain("export type MessageKey = never;");
    expect(source).toContain('export type Locale = "en" | "ja";');
  });
});

describe("collectDictionaries", () => {
  it("loads ts dictionaries through the bundle builder", async () => {
    const root = await appRoot({ "en.ts": "export default {};", "ja.ts": "export default {};" });
    const dictionaries = await collectDictionaries({
      alias: [],
      buildBundle: bundleOk,
      config,
      root,
      workDir: join(root, "work"),
    });
    expect(dictionaries.en).toEqual({ greeting: "hi en" });
    expect(dictionaries.ja).toEqual({ greeting: "hi ja" });
  });

  it("loads json dictionaries directly", async () => {
    const root = await appRoot({
      "en.json": JSON.stringify({ greeting: "hi" }),
      "ja.json": JSON.stringify({ greeting: "やあ" }),
    });
    const dictionaries = await collectDictionaries({
      alias: [],
      buildBundle: bundleOk,
      config,
      root,
      workDir: join(root, "work"),
    });
    expect(dictionaries.ja).toEqual({ greeting: "やあ" });
  });

  it("rejects missing, multiple, and malformed dictionary files", async () => {
    const missing = await appRoot({ "en.ts": "export default {};" });
    await expect(
      collectDictionaries({
        alias: [],
        buildBundle: bundleOk,
        config,
        root: missing,
        workDir: join(missing, "work"),
      }),
    ).rejects.toThrow("missing messages file for locale ja");
    const multiple = await appRoot({
      "en.ts": "export default {};",
      "ja.json": "{}",
      "ja.ts": "export default {};",
    });
    await expect(
      collectDictionaries({
        alias: [],
        buildBundle: bundleOk,
        config,
        root: multiple,
        workDir: join(multiple, "work"),
      }),
    ).rejects.toThrow("multiple messages files for locale ja");
    const invalid = await appRoot({ "en.json": "{nope", "ja.json": "{}" });
    await expect(
      collectDictionaries({
        alias: [],
        buildBundle: bundleOk,
        config,
        root: invalid,
        workDir: join(invalid, "work"),
      }),
    ).rejects.toThrow("is not valid JSON");
    const noDefault = await appRoot({
      "en.ts": "export const x = 1;",
      "ja.ts": "export default {};",
    });
    await expect(
      collectDictionaries({
        alias: [],
        buildBundle: bundleNoDefault,
        config,
        root: noDefault,
        workDir: join(noDefault, "work"),
      }),
    ).rejects.toThrow("must default-export an object");
  });
});

describe("unusedMessageNotes", () => {
  it("stays quiet without i18n or without keys", async () => {
    const root = await appRoot({});
    expect(
      await unusedMessageNotes({
        config: resolveConfig({ title: "x" }),
        dictionaries: {},
        root,
      }),
    ).toEqual([]);
    expect(
      await unusedMessageNotes({
        config: resolveConfig({ i18n: { locales: ["en", "ja"] }, title: "x" }),
        dictionaries: {},
        root,
      }),
    ).toEqual([]);
    expect(
      await unusedMessageNotes({
        config: resolveConfig({ i18n: { locales: ["en", "ja"] }, title: "x" }),
        dictionaries: { en: {} },
        root,
      }),
    ).toEqual([]);
  });
});

const bundleNoDefault = async (_entry: string, outDir: string): Promise<void> => {
  await mkdir(outDir, { recursive: true });
  const name = outDir.endsWith("-ja") ? "ja" : "en";
  await writeFile(join(outDir, `entry-messages-${name}.js`), "export const x = 1;\n");
};

describe("validationMessagesFromDictionaries", () => {
  it("extracts validation overrides per locale", async () => {
    const { validationMessagesFromDictionaries } = await import("../src/build/i18n-messages.ts");
    expect(
      validationMessagesFromDictionaries({
        config,
        dictionaries: {
          en: { greeting: "hi" },
          ja: { greeting: "やあ", "validation.required": "{field} は必須です" },
        },
      }),
    ).toEqual({
      defaultLocale: "en",
      messageFormat: "simple",
      messages: { ja: { required: "{field} は必須です" } },
    });
    expect(
      validationMessagesFromDictionaries({
        config,
        dictionaries: { en: { greeting: "hi" }, ja: { greeting: "やあ" } },
      }),
    ).toBeUndefined();
  });

  it("rejects an unknown validation code", async () => {
    const { validationMessagesFromDictionaries } = await import("../src/build/i18n-messages.ts");
    expect(() =>
      validationMessagesFromDictionaries({
        config,
        dictionaries: { en: {}, ja: { "validation.not_a_strng": "x" } },
      }),
    ).toThrow("unknown validation code");
  });

  it("keeps validation keys out of the unused-message notes", async () => {
    const root = await appRoot({});
    expect(
      await unusedMessageNotes({
        config: resolveConfig({ i18n: { locales: ["en", "ja"] }, title: "x" }),
        dictionaries: { en: { "validation.required": "{field} is required" } },
        root,
      }),
    ).toEqual([]);
  });
});

describe("generateI18nModule validation messages", () => {
  it("returns the validation overrides beside the notes", async () => {
    const root = await appRoot({
      "en.json": JSON.stringify({ greeting: "hi" }),
      "ja.json": JSON.stringify({ greeting: "やあ", "validation.required": "{field} は必須です" }),
    });
    const result = await generateI18nModule({
      alias: [],
      buildBundle: bundleOk,
      config: resolveConfig({ i18n: { locales: ["en", "ja"] }, title: "x" }),
      root,
      workDir: join(root, "work"),
    });
    expect(result.validationMessages).toEqual({
      defaultLocale: "en",
      messageFormat: "simple",
      messages: { ja: { required: "{field} は必須です" } },
    });
  });

  it("omits validation messages when no dictionary overrides one", async () => {
    const root = await appRoot({
      "en.json": JSON.stringify({ greeting: "hi" }),
      "ja.json": JSON.stringify({ greeting: "やあ" }),
    });
    const result = await generateI18nModule({
      alias: [],
      buildBundle: bundleOk,
      config: resolveConfig({ i18n: { locales: ["en", "ja"] }, title: "x" }),
      root,
      workDir: join(root, "work"),
    });
    expect(result.validationMessages).toBeUndefined();
  });

  it("treats a locale without a dictionary as empty", async () => {
    const { validationMessagesFromDictionaries } = await import("../src/build/i18n-messages.ts");
    expect(
      validationMessagesFromDictionaries({
        config,
        dictionaries: { en: { "validation.required": "{field} is required" } },
      }),
    ).toEqual({
      defaultLocale: "en",
      messageFormat: "simple",
      messages: { en: { required: "{field} is required" } },
    });
  });
});

describe("pageMessagesFromDictionaries", () => {
  it("extracts page overrides per locale", async () => {
    const { pageMessagesFromDictionaries } = await import("../src/build/i18n-messages.ts");
    expect(
      pageMessagesFromDictionaries({
        config,
        dictionaries: {
          en: { greeting: "hi", "page.loading": "Please wait" },
          ja: { greeting: "やあ", "page.retry": "再試行" },
        },
      }),
    ).toEqual({
      defaultLocale: "en",
      messages: { en: { loading: "Please wait" }, ja: { retry: "再試行" } },
    });
    expect(
      pageMessagesFromDictionaries({
        config,
        dictionaries: { en: { greeting: "hi" }, ja: { greeting: "やあ" } },
      }),
    ).toBeUndefined();
    expect(
      pageMessagesFromDictionaries({
        config,
        dictionaries: { en: { "page.loading": "Please wait" } },
      }),
    ).toEqual({ defaultLocale: "en", messages: { en: { loading: "Please wait" } } });
  });

  it("rejects an unknown page message", async () => {
    const { pageMessagesFromDictionaries } = await import("../src/build/i18n-messages.ts");
    expect(() =>
      pageMessagesFromDictionaries({
        config,
        dictionaries: { en: {}, ja: { "page.loadng": "x" } },
      }),
    ).toThrow("unknown page message");
  });

  it("keeps page keys out of the unused-message notes", async () => {
    const root = await appRoot({});
    expect(
      await unusedMessageNotes({
        config: resolveConfig({ i18n: { locales: ["en", "ja"] }, title: "x" }),
        dictionaries: { en: { "page.loading": "Please wait" } },
        root,
      }),
    ).toEqual([]);
  });

  it("returns the page overrides beside the notes", async () => {
    const root = await appRoot({
      "en.json": JSON.stringify({ greeting: "hi", "page.loading": "Please wait" }),
      "ja.json": JSON.stringify({ greeting: "やあ", "page.loading": "読み込み中" }),
    });
    const result = await generateI18nModule({
      alias: [],
      buildBundle: bundleOk,
      config: resolveConfig({ i18n: { locales: ["en", "ja"] }, title: "x" }),
      root,
      workDir: join(root, "work"),
    });
    expect(result.pageMessages).toEqual({
      defaultLocale: "en",
      messages: { en: { loading: "Please wait" }, ja: { loading: "読み込み中" } },
    });
  });
});
