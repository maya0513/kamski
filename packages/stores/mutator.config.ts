import { defineConfig } from "@mizchi/mutator";

// Mutation testing runs locally only when instructed, through scripts/run-mutator.ts
// So the raw kill rate and accepted counts are recorded in mutator.record.json.
// The default scope is the diff.
// The standing scope is code that can fail silently with a plausible wrong answer.
// Concurrency stays at 4 to avoid load-contaminated verdicts.
// Subsumed, hang-prone, and non-minimal relational mutants are skipped, and the
// expensive packages cap mutants per line, so a full run stays within one to
// two hours. Capped mutants stay Pending and are recorded as such in
// mutator.record.json; the score covers executed mutants only.

export default defineConfig({
  concurrency: 4,
  minimalRelational: true,
  mutantsPerLine: 2,
  skipHangs: true,
  skipSubsumed: true,
  include: [
    "src/account-sql.ts",
    "src/account-stores-d1.ts",
    "src/account-stores-sqlite.ts",
    "src/auth-state-store-kv.ts",
    "src/auth-state-store.ts",
    "src/d1-migration.ts",
    "src/endpoint-idempotency-store-d1.ts",
    "src/endpoint-idempotency-store-sqlite.ts",
    "src/endpoint-idempotency-store.ts",
    "src/expiry-tracker.ts",
    "src/job-dedupe-store-d1.ts",
    "src/job-dedupe-store-sqlite.ts",
    "src/job-dedupe-store.ts",
    "src/mail-outbox-store-deferred.ts",
    "src/mail-outbox-store.ts",
    "src/object-store-file.ts",
    "src/object-store-r2.ts",
    "src/object-store.ts",
    "src/page-cache-declaration.ts",
    "src/page-cache-store-d1.ts",
    "src/page-cache-store-kv.ts",
    "src/page-cache-store-kv-prune.ts",
    "src/page-cache-store-sqlite.ts",
    "src/page-cache-store.ts",
    "src/password-change-sql.ts",
    "src/password-change-store.ts",
    "src/password-reset-sql.ts",
    "src/password-reset-store.ts",
    "src/rate-limit-store-d1.ts",
    "src/rate-limit-store-sqlite.ts",
    "src/rate-limit-store.ts",
    "src/rate-limit-window.ts",
    "src/schema-version.ts",
    "src/session-store-d1.ts",
    "src/session-store-sqlite.ts",
    "src/session-entry.ts",
    "src/session-store.ts",
    "src/sqlite-schema.ts",
    "src/sqlite-scope.ts",
    "src/store-encryption.ts",
    "src/tag-generations.ts",
  ],
});
