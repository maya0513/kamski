import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import {
  collectDictionaries,
  i18nModuleSource,
  unusedMessageNotes,
} from "../src/build/i18n-messages.ts";
import { resolveConfig } from "../src/config.ts";
import { validateI18nConfig } from "../src/i18n/config.ts";

const config = validateI18nConfig({ defaultLocale: "en", locales: ["en", "ja"] });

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
        config: resolveConfig({ i18n: { defaultLocale: "en", locales: ["en", "ja"] }, title: "x" }),
        dictionaries: {},
        root,
      }),
    ).toEqual([]);
    expect(
      await unusedMessageNotes({
        config: resolveConfig({ i18n: { defaultLocale: "en", locales: ["en", "ja"] }, title: "x" }),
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
