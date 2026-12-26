import {
  defineEndpoint,
  paginateQuery,
  paginatedOutput,
  paginationQuery,
} from "@kamski-js/backend";
import { v } from "@kamski-js/validation";
import type { AppCtx } from "../kamski.server.ts";

export const recordStatusSchema = v.union([
  v.literal("active"),
  v.literal("archived"),
  v.literal("paused"),
]);

export const recordOutput = v.object({
  id: v.string(),
  owner: v.string(),
  status: recordStatusSchema,
  summary: v.string(),
  title: v.string(),
  updatedAt: v.string(),
  version: v.number({ int: true, min: 1 }),
});

export default defineEndpoint(
  {
    auth: "public",
    input: {
      query: v.object({
        ...paginationQuery({ defaultPerPage: 3, maxPerPage: 50 }),
        q: v.optional(v.string()),
        status: v.optional(recordStatusSchema),
      }),
    },
    method: "GET",
    output: paginatedOutput(recordOutput),
    path: "/api/records",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const needle = (input.query.q ?? "").trim().toLowerCase();
    const filtered = ctx.records.filter(
      (record) =>
        (input.query.status === undefined || record.status === input.query.status) &&
        (needle === "" ||
          `${record.title} ${record.summary} ${record.owner}`.toLowerCase().includes(needle)),
    );
    return paginateQuery(filtered, input.query, { defaultPerPage: 3, maxPerPage: 50 });
  },
);
