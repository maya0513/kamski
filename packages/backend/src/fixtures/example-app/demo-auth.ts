import { json, defineRequirement } from "../../index.ts";

export interface DemoUser {
  name: string;
}

export const demoUser = defineRequirement<DemoUser, unknown>("demoUser", (request) => {
  const name = request.headers.get("x-demo-user");
  if (name === null) {
    return { ok: false, response: json(401, { error: "unauthorized" }) };
  }
  return { ok: true, value: { name } };
});
