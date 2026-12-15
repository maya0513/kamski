import { Component, type ComponentChildren } from "preact";
import { describe, expect, it } from "vite-plus/test";
import { resolveConfig } from "../src/config.ts";
import { layoutElement } from "../src/render/slot.ts";
import { streamDocumentResponse } from "../src/render/stream-document.ts";
import type { LayoutProps } from "../src/routing/manifest.ts";

describe("config integration", () => {
  it("takes the default locale from lang", () => {
    const config = resolveConfig({ i18n: { locales: ["ja", "en"] }, lang: "ja" });
    expect(config.lang).toBe("ja");
    expect(config.i18n?.defaultLocale).toBe("ja");
    expect(config.i18n?.locales).toEqual(["ja", "en"]);
  });

  it("canonicalizes lang and requires it among the locales", () => {
    expect(resolveConfig({ i18n: { locales: ["ja-JP"] }, lang: "ja-jp" }).lang).toBe("ja-JP");
    expect(() => resolveConfig({ i18n: { locales: ["ja"] }, lang: "en" })).toThrow(
      "lang en is the default locale and must be one of i18n.locales",
    );
    expect(
      resolveConfig({ i18n: { defaultLocale: "ja", locales: ["ja"] } as never, lang: "ja" }).lang,
    ).toBe("ja");
    expect(() =>
      resolveConfig({ i18n: { defaultLocale: "en", locales: ["ja", "en"] } as never, lang: "ja" }),
    ).toThrow("i18n.defaultLocale must match lang");
  });

  it("rejects a messagesDir overlapping another directory", () => {
    expect(() =>
      resolveConfig({
        i18n: { locales: ["en"], messagesDir: "routes/messages" },
      }),
    ).toThrow("must not overlap");
    expect(() => resolveConfig({ i18n: { locales: ["en"], messagesDir: "routes" } })).toThrow(
      "must not overlap",
    );
  });

  it("validates lang as a BCP 47 tag without i18n", () => {
    expect(resolveConfig({ lang: "JA-jp" }).lang).toBe("ja-JP");
    expect(() => resolveConfig({ lang: "en_US" })).toThrow("lang must be a BCP 47");
  });
});

describe("streamDocumentResponse alternates", () => {
  it("writes hreflang links into the streamed head", async () => {
    const response = await streamDocumentResponse(
      { body: streamBody(), locale: "ja", meta: undefined, title: "題" },
      {
        alternates: [
          { href: "https://example.com/", locale: "en" },
          { href: "https://example.com/ja", locale: "ja" },
        ],
        defaultAlternateHref: "https://example.com/",
        lang: "ja",
        loaderSrc: "/assets/client.js",
        navigation: "document",
      },
    );
    const html = await response.text();
    expect(html).toContain('<html lang="ja">');
    expect(html).toContain('hreflang="ja" href="https://example.com/ja"');
    expect(html).toContain('hreflang="x-default" href="https://example.com/"');
  });
});

async function* streamBody(): AsyncGenerator<string, never[], undefined> {
  yield "<main>hi</main>";
  return [];
}

describe("layoutElement", () => {
  it("rejects class components", () => {
    class ClassLayout extends Component<LayoutProps<never>> {
      public override render(): ComponentChildren {
        return null;
      }
    }
    expect(() =>
      layoutElement(ClassLayout, { locale: "en", params: {}, pathname: "/", slots: {} }, null),
    ).toThrow("layout must be a component function");
  });
});
