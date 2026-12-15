import { validateI18nConfig, type ResolvedI18nConfig } from "../src/config.ts";

export const baseI18nConfig: ResolvedI18nConfig = validateI18nConfig(
  {
    locales: ["en", "ja"],
  },
  "en",
);
