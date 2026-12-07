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
