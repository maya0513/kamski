import { endpoint, v } from "@kamski-js/backend";
import { sessionRequirement } from "../auth.ts";

export default endpoint(
  {
    auth: { requires: [sessionRequirement] },
    method: "GET",
    output: v.object({ id: v.string(), name: v.string(), role: v.string() }),
    path: "/api/me",
  },
  (_input, _ctx, [session]) => ({
    id: session.data.userId,
    name: session.data.name,
    role: session.data.role,
  }),
);
