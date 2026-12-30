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
    errors: versionConflictErrors,
    input: {
      body: v.object({
        owner: v.string({ minLength: 1 }),
        status: recordStatusSchema,
        summary: v.string({ minLength: 1 }),
        title: v.string({ minLength: 1 }),
      }),
      headers: ifMatchHeaders,
      params: v.object({ id: v.string({ minLength: 1 }) }),
    },
    invalidates: [],
    method: "PUT",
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
    const previousVersion = record.version;
    record.owner = input.body.owner;
    record.status = input.body.status;
    record.summary = input.body.summary;
    record.title = input.body.title;
    touchRecord(record);
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "record.replace",
      record.id,
      `v${previousVersion} -> v${record.version}`,
    );
    return withResponse(record, { headers: { etag: recordEtag(record) } });
  },
);
