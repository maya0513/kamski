import { defineConfig } from "@kamski-js/frontend";

export default defineConfig({
  title: "kamski basic example",
  lang: "en",
  // 基底 URL を置くと、ビルド時に sitemap.xml を出す。
  site: "https://example.com",
  // 画面遷移を HTML 差し替え型にする明示の有効化。
  clientNavigation: true,
  // エンドポイント宣言から OpenAPI 仕様を dist/openapi.json へ生成する。
  openapi: { title: "kamski basic example API", version: "0.1.0" },
});
