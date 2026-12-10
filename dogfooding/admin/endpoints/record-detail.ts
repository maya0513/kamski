import { endpoint, json, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";
import { recordOutput } from "./records.ts";

export default endpoint(
  {
    auth: "public",
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: recordOutput,
    path: "/api/records/[id]",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const record = ctx.records.find((entry) => entry.id === input.params.id);
    if (record === undefined) {
      return json(404, { error: "record_not_found" });
    }
    return record;
  },
);
