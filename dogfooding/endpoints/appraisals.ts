import { endpoint, multipart, v } from "@kamski-js/backend";
import type { AppCtx } from "../kamski.server.ts";

export default endpoint(
  {
    auth: "public",
    input: {
      body: multipart(
        v.object({
          contact: v.string({ pattern: /@/ }),
          fossilName: v.string({ minLength: 1 }),
          lengthCm: v.optional(v.coerce.number({ min: 0 })),
          note: v.optional(v.string()),
          photo: v.file({ maxSize: 200_000, types: ["image/png", "image/jpeg"] }),
          submitter: v.string({ minLength: 1 }),
          willingToLend: v.optional(v.coerce.boolean()),
        }),
      ),
    },
    method: "POST",
    output: v.object({
      id: v.string(),
      lengthCm: v.union([v.number(), v.null()]),
      photoName: v.string(),
      photoSize: v.number(),
      receivedAt: v.string(),
      willingToLend: v.boolean(),
    }),
    path: "/api/appraisals",
  },
  (input, ctx: Readonly<AppCtx>) => {
    const appraisal = {
      contact: input.body.contact,
      fossilName: input.body.fossilName,
      id: `appraisal-${ctx.counters.nextAppraisalSeq}`,
      lengthCm: input.body.lengthCm ?? null,
      note: input.body.note ?? "",
      photoName: input.body.photo.name,
      photoSize: input.body.photo.size,
      photoType: input.body.photo.type,
      receivedAt: new Date().toISOString(),
      submitter: input.body.submitter,
      willingToLend: input.body.willingToLend ?? false,
    };
    ctx.counters.nextAppraisalSeq += 1;
    ctx.appraisals.push(appraisal);
    return appraisal;
  },
);
