import { defineRequirement } from "../../../src/index.ts";

export const fixtureUser = defineRequirement<{ name: string }, unknown>("fixtureUser", () => ({
  ok: true,
  value: { name: "fixture" },
}));

