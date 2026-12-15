import { defineEndpoint } from "@kamski-js/backend";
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
});

export default defineEndpoint(
  {
    auth: "public",
    input: {
      query: v.object({
        page: v.optional(v.coerce.number({ int: true, min: 1 })),
        perPage: v.optional(v.coerce.number({ int: true, max: 50, min: 1 })),
        q: v.optional(v.string()),
        status: v.optional(recordStatusSchema),
      }),
    },
    method: "GET",
    output: v.object({
      items: v.array(recordOutput),
      page: v.number(),
      perPage: v.number(),
      total: v.number(),
      totalPages: v.number(),
    }),
    path: "/api/records",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const page = input.query.page ?? 1;
    const perPage = input.query.perPage ?? 3;
    const needle = (input.query.q ?? "").trim().toLowerCase();
    const filtered = ctx.records.filter(
      (record) =>
        (input.query.status === undefined || record.status === input.query.status) &&
        (needle === "" ||
          `${record.title} ${record.summary} ${record.owner}`.toLowerCase().includes(needle)),
    );
    const start = (page - 1) * perPage;
    return {
      items: filtered.slice(start, start + perPage),
      page,
      perPage,
      total: filtered.length,
      totalPages: Math.ceil(filtered.length / perPage),
    };
  },
);
