import { defineEndpoint, json } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { recordAudit } from "../server/audit.ts";
import { csrfRequirement, memberRequirement, sessionRequirement } from "../server/auth.ts";
import type { AppCtx } from "../kamski.server.ts";
import { recordOutput, recordStatusSchema } from "./records.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, memberRequirement] },
    errors: {
      404: v.object({ error: v.literal("record_not_found") }),
    },
    input: {
      body: v.object({ status: recordStatusSchema }),
      params: v.object({ id: v.string({ minLength: 1 }) }),
    },
    method: "POST",
    output: recordOutput,
    path: "/api/records/[id]/status",
  },
  (input, ctx: Readonly<AppCtx>, [session]) => {
    const record = ctx.records.find((entry) => entry.id === input.params.id);
    if (record === undefined) {
      return json(404, { error: "record_not_found" });
    }
    const previous = record.status;
    record.status = input.body.status;
    record.updatedAt = new Date().toISOString().slice(0, 10);
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "record.status",
      record.id,
      `${previous} -> ${record.status}`,
    );
    return record;
  },
);
