import { defineEndpoint, json, noContent, withResponse } from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import { recordAudit } from "../server/audit.ts";
import { adminRequirement, csrfRequirement, sessionRequirement } from "../server/auth.ts";
import {
  checkIfMatch,
  ifMatchHeaders,
  recordEtag,
  recordEtagHeader,
  versionConflictErrors,
} from "../server/record-version.ts";
import type { AppCtx } from "../kamski.server.ts";

export default defineEndpoint(
  {
    auth: { requires: [sessionRequirement, csrfRequirement, adminRequirement] },
    errors: versionConflictErrors,
    input: {
      headers: ifMatchHeaders,
      params: v.object({ id: v.string({ minLength: 1 }) }),
    },
    invalidates: [],
    method: "DELETE",
    output: noContent(),
    path: "/api/records/[id]",
    responseHeaders: recordEtagHeader,
  },
  (input, ctx: Readonly<AppCtx>, [session]) => {
    const index = ctx.records.findIndex((entry) => entry.id === input.params.id);
    const record = ctx.records[index];
    if (record === undefined) {
      return json(404, { error: "record_not_found" });
    }
    const precondition = checkIfMatch(record, input.headers["if-match"]);
    if (precondition !== null) {
      return precondition;
    }
    ctx.records.splice(index, 1);
    recordAudit(
      ctx,
      { id: session.data.userId, role: session.data.role },
      "record.delete",
      record.id,
      `deleted at v${record.version}`,
    );
    return withResponse(undefined, { headers: { etag: recordEtag(record) } });
  },
);
