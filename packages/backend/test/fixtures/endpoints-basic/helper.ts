import { requirement } from "../../../src/index.ts";

export const fixtureUser = requirement<{ name: string }, unknown>("fixtureUser", () => ({
  ok: true,
  value: { name: "fixture" },
}));

