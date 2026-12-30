import { defineEndpoint, json, withResponse } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { recordAudit } from "../server/audit.ts";
import { csrfRequirement, memberRequirement, sessionRequirement } from "../server/auth.ts";
import {
  checkIfMatch,
  ifMatchHeaders,
  recordEtag,
  recordEtagHeader,
  touchRecord,
  versionConflictErrors,
} from "../server/record-version.ts";
import type { AppCtx } from "../kamski.server.ts";
import { recordOutput, recordStatusSchema } from "./records.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, memberRequirement] },
    errors: {
      ...versionConflictErrors,
      400: v.object({ error: v.literal("empty_patch") }),
    },
    input: {
      body: v.object({
        owner: v.optional(v.string({ minLength: 1 })),
        status: v.optional(recordStatusSchema),
        summary: v.optional(v.string({ minLength: 1 })),
        title: v.optional(v.string({ minLength: 1 })),
      }),
      headers: ifMatchHeaders,
      params: v.object({ id: v.string({ minLength: 1 }) }),
    },
    invalidates: [],
    method: "PATCH",
    output: recordOutput,
    path: "/api/records/[id]",
    responseHeaders: recordEtagHeader,
  },
  (input, ctx: Readonly<AppCtx>, [session]) => {
    const record = ctx.records.find((entry) => entry.id === input.params.id);
    if (record === undefined) {
      return json(404, { error: "record_not_found" });
    }
    const precondition = checkIfMatch(record, input.headers["if-match"]);
    if (precondition !== null) {
      return precondition;
    }
    const { owner, status, summary, title } = input.body;
    if (
      owner === undefined &&
      status === undefined &&
      summary === undefined &&
      title === undefined
    ) {
      return json(400, { error: "empty_patch" });
    }
    const previousVersion = record.version;
    if (owner !== undefined) {
      record.owner = owner;
    }
    if (status !== undefined) {
      record.status = status;
    }
    if (summary !== undefined) {
      record.summary = summary;
    }
    if (title !== undefined) {
      record.title = title;
    }
    touchRecord(record);
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "record.update",
      record.id,
      `v${previousVersion} -> v${record.version}`,
    );
    return withResponse(record, { headers: { etag: recordEtag(record) } });
  },
);
