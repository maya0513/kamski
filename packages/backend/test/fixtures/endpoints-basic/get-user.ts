import { defineEndpoint, v } from "../../../src/index.ts";
import { fixtureUser } from "./helper.ts";

export default defineEndpoint(
  {
    auth: { requires: [fixtureUser] },
    input: { params: v.object({ id: v.string() }) },
    method: "GET",
    output: v.object({ id: v.string() }),
    path: "/users/[id]",
  },
  async (input): Promise<{ id: string }> => ({ id: input.params.id }),
);
