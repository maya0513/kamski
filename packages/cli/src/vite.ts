import type { Plugin, UserConfig } from "vite";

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
