import { defineConfig } from "@mizchi/mutator";

export default defineConfig({
  concurrency: 4,
  include: [
    "src/d1-migration.ts",
    "src/expiry-tracker.ts",
    "src/page-cache-store.ts",
    "src/page-cache-store-d1.ts",
    "src/page-cache-store-kv.ts",
    "src/page-cache-store-sqlite.ts",
    "src/schema-version.ts",
    "src/session-store.ts",
    "src/session-store-d1.ts",
    "src/session-store-sqlite.ts",
    "src/sqlite-schema.ts",
  ],
});
