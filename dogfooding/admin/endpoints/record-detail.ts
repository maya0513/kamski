import { defineEndpoint, json, withResponse } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { recordEtag, recordEtagHeader } from "../server/record-version.ts";
import type { AppCtx } from "../kamski.server.ts";
import { recordOutput } from "./records.ts";

export default defineEndpoint(
  {
    auth: "public",
    errors: {
      404: v.object({ error: v.literal("record_not_found") }),
    },
    input: { params: v.object({ id: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: recordOutput,
    path: "/api/records/[id]",
    responseHeaders: recordEtagHeader,
  },
  (input, ctx: Readonly<AppCtx>) => {
    const record = ctx.records.find((entry) => entry.id === input.params.id);
    if (record === undefined) {
      return json(404, { error: "record_not_found" });
    }
    return withResponse(record, { headers: { etag: recordEtag(record) } });
  },
);
