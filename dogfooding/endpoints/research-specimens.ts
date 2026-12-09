import { endpoint, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";
import { specimenOutput } from "./specimens.ts";

export default endpoint(
  {
    auth: "public",
    input: {
      query: v.object({
        page: v.optional(v.coerce.number({ int: true, min: 1 })),
        perPage: v.optional(v.coerce.number({ int: true, min: 1, max: 50 })),
      }),
    },
    method: "GET",
    output: v.object({
      items: v.array(specimenOutput),
      page: v.number(),
      perPage: v.number(),
      total: v.number(),
    }),
    path: "/api/research/specimens",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const page = input.query.page ?? 1;
    const perPage = input.query.perPage ?? 3;
    const start = (page - 1) * perPage;
    return {
      items: ctx.specimens.slice(start, start + perPage),
      page,
      perPage,
      total: ctx.specimens.length,
    };
  },
);
