import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  title: "kamski basic example",
  lang: "en",
  // サイトの基底 URL。設定するとビルド時に sitemap.xml を生成する。
  site: "https://example.com",
  // CSR ナビゲーション（HTML 差し替え）を明示的に有効化する。
  clientNavigation: true,
  // エンドポイント宣言から OpenAPI 仕様を dist/openapi.json へ出す。
  openapi: { title: "kamski basic example API", version: "0.1.0" },
});
