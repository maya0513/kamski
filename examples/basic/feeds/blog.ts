import { feed } from "@kamski-js/frontend";
import type { AppCtx } from "../kamski.server.ts";

/**
 * RSS フィードの宣言。items は load と同じ共有 ctx を受け取り、
 * ビルド時に実行されて dist/blog.xml として書き出される。ctx の
 * 型はアプリ側の AppCtx に寄せる（load と同じ扱い）。
 */
export default feed(
  {
    description: "kamski basic example の更新情報",
    language: "ja",
    link: "https://example.com",
    path: "/blog.xml",
    title: "kamski basic example blog",
  },
  async ({ ctx }) => {
    await Promise.resolve();
    const appCtx = ctx as AppCtx;
    return [
      {
        date: new Date("2026-12-01T00:00:00Z"),
        description: `${appCtx.siteName} を公開した。`,
        link: "/",
        title: "サイトを公開した",
      },
      {
        date: new Date("2026-12-05T00:00:00Z"),
        link: "/about",
        title: "このサイトについて",
      },
    ];
  },
);
