import { endpoint, json, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";
import { specimenOutput } from "./specimens.ts";

export default endpoint(
  {
    auth: "public",
    input: { params: v.object({ slug: v.string({ minLength: 1 }) }) },
    method: "GET",
    output: specimenOutput,
    path: "/api/specimens/[slug]",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const specimen = ctx.specimens.find((entry) => entry.slug === input.params.slug);
    if (specimen === undefined) {
      return json(404, { error: "specimen_not_found" });
    }
    return specimen;
  },
);
