import type { UserConfig } from "vite-plus";

// 両パッケージで共通のリント・整形・カバレッジ方針。パッケージ固有の
// overrides、pack の入口、coverage の対象だけを各 vite.config.ts が持つ。
type LintConfig = NonNullable<UserConfig["lint"]>;
type LintOverrides = NonNullable<LintConfig["overrides"]>;
type CoverageConfig = NonNullable<NonNullable<UserConfig["test"]>["coverage"]>;

export const sharedFmt: NonNullable<UserConfig["fmt"]> = {
  // 生成物と fixture は整形しない（fixture は入力データとしてそのまま保つ）。
  ignorePatterns: ["dist/**", "coverage/**", "src/fixtures/**",
      "src/.tmp-*/**", "src/.tmp-*/**"],
};

export function sharedLint(overrides: LintOverrides): LintConfig {
  return {
    ignorePatterns: ["dist/**", "coverage/**", "src/fixtures/**",
      "src/.tmp-*/**", "src/.tmp-*/**"],
    // 型感知に加えて型チェック自体も lint の一部にし、警告は残さない。
    options: { typeAware: true, typeCheck: true, denyWarnings: true },
    // 全カテゴリを error にそろえ、切るルールは rules と overrides だけに限る。
    categories: {
      correctness: "error",
      suspicious: "error",
      pedantic: "error",
      perf: "error",
      style: "error",
      restriction: "error",
      nursery: "error",
    },
    rules: {
      // Promise の取りこぼしと誤用は型で検出する。
      "typescript/no-floating-promises": "error",
      "typescript/no-misused-promises": "error",
      "typescript/await-thenable": "error",
      "typescript/method-signature-style": ["error", "method"],
      // ここから先は意図的に切るルール。tsc が上位互換になるもの、
      // フォーマッタの領分のもの、慣用と衝突するものに限る。
      "no-undef": "off",
      "no-undefined": "off",
      "id-length": "off",
      "no-magic-numbers": "off",
      "no-async-await": "off",
      "no-optional-chaining": "off",
      "no-rest-spread-properties": "off",
      "prefer-readonly-parameter-types": "off",
      "func-style": "off",
      "no-use-before-define": "off",
      "sort-imports": "off",
      "sort-vars": "off",
      "sort-keys": "off",
      "one-var": "off",
      "no-ternary": "off",
      "no-null": "off",
      "import-style": "off",
      // 複雑さは禁止ではなく上限で抑える。
      "max-statements": ["error", { max: 50 }],
      "max-lines-per-function": ["error", { max: 150 }],
      complexity: ["error", { max: 20 }],
      "max-lines": ["error", { max: 400 }],
      "max-classes-per-file": ["error", 0],
    },
    // ファイル単位の逸脱は、境界の事情が本当に違う場所だけに置く。
    overrides: [
      ...overrides,
      {
        // tla-ts models declare state with let and index into bounded arrays.
        files: ["src/**/*.tla.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/non-nullable-type-assertion-style": "off",
          "typescript/no-non-null-assertion": "off",
        },
      },
      {
        // テストと bench は検証対象を素直に書くため、unsafe 系と明示型の規律を緩める。
        files: ["src/**/*.test.ts", "src/**/*.test.tsx", "src/**/*.test-helpers.ts",
      "src/test-helpers.ts", "src/**/*.test-helpers.tsx",
      "src/test-helpers.tsx", "src/**/*.test-contract.ts", "src/**/*.bench.ts", "src/**/*.tla.ts", "src/global.test-setup.ts"],
        rules: {
          "typescript/no-unsafe-type-assertion": "off",
          "typescript/no-unsafe-argument": "off",
          "typescript/no-unsafe-assignment": "off",
          "typescript/no-unsafe-call": "off",
          "typescript/no-unsafe-member-access": "off",
          "typescript/no-unsafe-return": "off",
          "no-empty-function": "off",
          "class-methods-use-this": "off",
          "typescript/explicit-member-accessibility": "off",
          "typescript/explicit-function-return-type": "off",
          "typescript/strict-void-return": "off",
          "typescript/dot-notation": "off",
          "no-await-expression-member": "off",
          "prefer-import-meta-properties": "off",
          "init-declarations": "off",
          "no-proto": "off",
          "prefer-object-has-own": "off",
          "no-useless-undefined": "off",
          "require-await": "off",
          "typescript/require-await": "off",
        },
      },
    ],
  };
}

export function sharedPack(entry: string[]): NonNullable<UserConfig["pack"]> {
  return {
    entry,
    dts: true,
    format: "esm",
    fixedExtension: false,
  };
}

export function sharedCoverage(include: string[], exclude: string[]): CoverageConfig {
  return {
    provider: "v8",
    include,
    exclude: [
      ...exclude,
      "src/**/*.test.ts",
      "src/**/*.test.tsx",
      "src/**/*.test-helpers.ts",
      "src/test-helpers.ts",
      "src/**/*.test-helpers.tsx",
      "src/test-helpers.tsx",
      "src/**/*.test-contract.ts",
      "src/**/*.bench.ts",
      "src/**/*.tla.ts",
      "src/fixtures/**",
      "src/.tmp-*/**",
      "src/global.test-setup.ts",
    ],
    // 全指標100%を下回ったら落とす。
    thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
  };
}
