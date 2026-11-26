/**
 * Vite+ プラグイン：kamski アプリに必要な唯一のビルド配線。
 *
 * 習った相手：Fresh 2（Vite プラグインへ移行した）と Vite+ 自身
 * （vite.config.ts 1本が dev/build/lint/test/task の設定を持つ）。
 * このプラグインは Oxc 経由で JSX を Preact の automatic runtime に
 * 固定するため、routes/ と islands/ の .tsx はファイルごとに `h` を
 * import しなくてよい。
 */
import type { Plugin } from "vite-plus";

export function kamskiPlugin(): Plugin {
  return {
    config() {
      return {
        oxc: {
          jsx: {
            runtime: "automatic",
            importSource: "preact",
          },
        },
      };
    },
    name: "kamski",
  };
}
