import { defineConfig } from "@mizchi/mutator";

// 変異テストは常時ゲートではなく、指示があったときにだけ差分モードで回す。
export default defineConfig({
  include: ["src/**/*.ts"],
});
