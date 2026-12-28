import type { Plugin } from "vite";

export function kamskiPlugin(): Plugin {
  return {
    config(): { oxc: { jsx: { importSource: string; runtime: "automatic" } } } {
      return { oxc: { jsx: { importSource: "preact", runtime: "automatic" } } } as never;
    },
    name: "kamski",
  };
}
