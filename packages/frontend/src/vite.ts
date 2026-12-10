import type { Plugin, UserConfig } from "vite-plus";

export function kamskiPlugin(): Plugin {
  return {
    config(): UserConfig {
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
